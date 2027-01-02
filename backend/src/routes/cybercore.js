import express from 'express';
import crypto from 'crypto';
import { query } from '../db.js';
import { authenticate } from '../middleware/auth.js';
import { logInfo, logError } from '../logger.js';
import { getUserOrg } from './crm.js';
import { cybercore, deliver, hashToken, IT_CAPABILITY, seal } from '../lib/cybercore.js';
import { sendSingleAgentMessage } from '../lib/ai-agent-processor.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const oops = (res, where, err) => {
  logError(`cybercore.${where}`, err);
  res.status(500).json({ error: 'Erro interno na integração com o cyberCore' });
};

async function overview(orgId) {
  const [link, connections, agents] = await Promise.all([
    query(`SELECT token_prefix, created_at, company_name, connected_at, secret_enc IS NOT NULL AS connected FROM cybercore_integrations WHERE organization_id = $1`, [orgId]),
    query(`SELECT name, provider, status FROM connections WHERE organization_id = $1 AND provider NOT IN ('messenger', 'instagram') ORDER BY name`, [orgId]),
    query(
      `SELECT a.name, a.is_active, (SELECT COUNT(*)::int FROM ai_agent_connections c WHERE c.agent_id = a.id AND c.is_active) AS connections
         FROM ai_agents a WHERE a.organization_id = $1 AND $2 = ANY(a.capabilities::text[]) ORDER BY a.name`,
      [orgId, IT_CAPABILITY]
    ),
  ]);
  return {
    link: link.rows[0] || null,
    connections: connections.rows.map((c) => ({ name: c.name, provider: c.provider, online: c.status === 'connected' })),
    agents: agents.rows.map((a) => ({ name: a.name, active: a.is_active, connections: a.connections })),
  };
}

// ---------- tela ----------
export const panel = express.Router();
panel.use(authenticate);
panel.use(async (req, res, next) => {
  try {
    const org = await getUserOrg(req.userId);
    if (!org) return res.status(403).json({ error: 'Sem organização' });
    if (!['owner', 'admin'].includes(org.role)) return res.status(403).json({ error: 'Só o dono ou um administrador cuida desta integração' });
    req.orgId = org.organization_id;
    next();
  } catch (err) { oops(res, 'panel', err); }
});

panel.get('/', async (req, res) => {
  try { res.json(await overview(req.orgId)); } catch (err) { oops(res, 'overview', err); }
});

/** Avisa o cyberCore antes de perder o segredo. Se ele não responder, a troca acontece do mesmo jeito. */
const goodbye = (orgId) => cybercore(orgId, 'POST', '/disconnect', {}, 5000).catch((err) => logError('cybercore.goodbye', err));

// O token só aparece nesta resposta. Um novo derruba o anterior.
panel.post('/token', async (req, res) => {
  try {
    await goodbye(req.orgId);
    const token = `gi_${crypto.randomBytes(24).toString('hex')}`;
    await query(
      `INSERT INTO cybercore_integrations (organization_id, token_hash, token_prefix, created_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (organization_id) DO UPDATE SET token_hash = $2, token_prefix = $3, created_by = $4, created_at = NOW(), secret_enc = NULL, company_id = NULL, company_name = NULL, connected_at = NULL`,
      [req.orgId, hashToken(token), token.slice(0, 9), req.userId]
    );
    res.status(201).json({ token });
  } catch (err) { oops(res, 'token', err); }
});

panel.delete('/', async (req, res) => {
  try {
    await goodbye(req.orgId);
    await query(`DELETE FROM cybercore_integrations WHERE organization_id = $1`, [req.orgId]);
    res.json({ ok: true });
  } catch (err) { oops(res, 'revoke', err); }
});

panel.get('/tickets', async (req, res) => {
  try {
    const r = await cybercore(req.orgId, 'GET', '/tickets');
    if (!r) return res.json({ items: [] });
    res.json({ items: r.items });
  } catch (err) {
    logError('cybercore.tickets', err);
    res.status(502).json({ error: err.status ? err.message : 'O cyberCore não respondeu agora' });
  }
});

// ---------- cyberCore ----------
export const machine = express.Router();
machine.use(async (req, res, next) => {
  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (!/^gi_[0-9a-f]{48}$/.test(token)) return res.status(401).json({ error: 'Token inválido' });
    const r = await query(
      `SELECT i.organization_id, i.company_id, i.secret_enc IS NOT NULL AS connected, o.name FROM cybercore_integrations i JOIN organizations o ON o.id = i.organization_id WHERE i.token_hash = $1`,
      [hashToken(token)]
    );
    if (!r.rows[0]) return res.status(401).json({ error: 'Token não encontrado' });
    req.link = r.rows[0];
    next();
  } catch (err) { oops(res, 'auth', err); }
});

machine.post('/connect', async (req, res) => {
  try {
    const { secret, companyId, companyName } = req.body || {};
    if (typeof secret !== 'string' || !/^cwg_[\w-]{40,60}$/.test(secret) || !UUID.test(companyId || '')) return res.status(400).json({ error: 'Dados inválidos' });
    if (req.link.connected && req.link.company_id !== companyId) return res.status(409).json({ error: 'Este token já está em uso por outra empresa. Gere um novo no Whats Gleego.' });
    await query(
      `UPDATE cybercore_integrations SET secret_enc = $2, company_id = $3, company_name = $4, connected_at = NOW() WHERE organization_id = $1`,
      [req.link.organization_id, seal(secret), companyId, String(companyName || '').slice(0, 200)]
    );
    logInfo('cybercore.connected', { organizationId: req.link.organization_id });
    res.json({ organization: req.link.name });
  } catch (err) { oops(res, 'connect', err); }
});

machine.get('/status', async (req, res) => {
  try {
    const { connections, agents } = await overview(req.link.organization_id);
    res.json({ organization: req.link.name, connections, agents });
  } catch (err) { oops(res, 'status', err); }
});

machine.post('/disconnect', async (req, res) => {
  try {
    await query(`UPDATE cybercore_integrations SET secret_enc = NULL, connected_at = NULL WHERE organization_id = $1`, [req.link.organization_id]);
    res.json({ ok: true });
  } catch (err) { oops(res, 'disconnect', err); }
});

machine.post('/messages', async (req, res) => {
  try {
    const m = req.body || {};
    const valid = [m.id, m.conversationId, m.ticketId].every((v) => UUID.test(v || '')) && ['message', 'notice', 'resolved'].includes(m.kind)
      && Number.isInteger(m.ticketNumber) && typeof m.text === 'string' && m.text.trim() && m.text.length <= 12000;
    if (!valid) return res.status(400).json({ error: 'Mensagem inválida' });
    if (!req.link.connected) return res.status(401).json({ error: 'Integração desligada' });
    const r = await deliver(req.link.organization_id, m, (connection, phone, text) => sendSingleAgentMessage(connection, phone, text, null, 1, 'cyberCore'));
    if (r.ok) return res.json({ ok: true });
    res.status(r.status).json({ error: r.error, retry: r.retry === true });
  } catch (err) { oops(res, 'messages', err); }
});
