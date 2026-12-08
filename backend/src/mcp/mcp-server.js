import express from 'express';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { getUserOrg } from '../routes/crm.js';
import { hashApiToken } from '../routes/api-tokens.js';
import { TOOLS, ToolError } from './crm-tools.js';

/**
 * Servidor MCP do CRM (HTTP "streamable", sem estado): o Claude Code ou o Claude Desktop
 * chamam POST /api/mcp com o token pessoal (Authorization: Bearer gw_...).
 * Cada ação roda como o próprio usuário, pelas mesmas rotas da tela.
 */

const router = express.Router();
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'gleego-crm', title: 'Gleego CRM', version: '1.0.0' };
const INSTRUCTIONS = [
  'CRM do Gleego: negociações (cards) nos funis e a Carteira do SDR (contatos antes de virar negociação).',
  'Para achar ids use buscar_cards (cards) ou carteira_buscar (contatos). Datas são no horário de Brasília.',
  'Tudo que você fizer fica no histórico marcado como "via Claude", em nome do usuário dono do token.',
  'Antes de mover, marcar ganho/perdido ou trocar responsável, confirme com o usuário se o pedido não foi explícito.',
].join(' ');

let internalBase = null;
let internalFetch = (...a) => fetch(...a);
/** Endereço do próprio servidor, para as ferramentas usarem as rotas da tela */
export function setInternalApiBase(url) { internalBase = url.replace(/\/$/, ''); }
export function setInternalFetch(fn) { internalFetch = fn; }

function makeApi(userId, email) {
  const token = jwt.sign({ userId, email, via: 'mcp' }, process.env.JWT_SECRET, { expiresIn: '5m' });
  return async (method, path, body) => {
    if (!internalBase) throw new Error('MCP: endereço interno da API não configurado');
    const res = await internalFetch(`${internalBase}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Via': 'claude-mcp' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
    if (!res.ok) throw new ToolError(data?.error || `Erro ${res.status}`);
    return data;
  };
}

const lastTouch = new Map();

async function authenticateToken(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token.startsWith('gw_')) return null;
  const r = await query(
    `SELECT t.id, t.user_id, u.name, u.email
       FROM user_api_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.revoked_at IS NULL`,
    [hashApiToken(token)]
  );
  const row = r.rows[0];
  if (!row) return null;
  const org = await getUserOrg(row.user_id);
  if (!org) return null;

  const now = Date.now();
  if ((lastTouch.get(row.id) || 0) < now - 60_000) {
    lastTouch.set(row.id, now);
    query(`UPDATE user_api_tokens SET last_used_at = NOW() WHERE id = $1`, [row.id]).catch(() => {});
  }

  const groups = await query(
    `SELECT group_id FROM crm_user_group_members WHERE user_id = $1 AND is_supervisor = true`,
    [row.user_id]
  ).catch(() => ({ rows: [] }));

  return {
    tokenId: row.id,
    userId: row.user_id,
    userName: row.name,
    orgId: org.organization_id,
    role: org.role,
    isManager: ['owner', 'admin', 'manager'].includes(org.role),
    supervisedGroups: groups.rows.map((g) => g.group_id),
    api: makeApi(row.user_id, row.email),
  };
}

const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

const publicTool = ({ handler, ...t }) => t;

async function callTool(ctx, params) {
  const tool = TOOLS.find((t) => t.name === params?.name);
  if (!tool) return { error: [-32602, `Ferramenta desconhecida: ${params?.name}`] };
  try {
    const out = await tool.handler(ctx, params.arguments || {});
    return { result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out } };
  } catch (e) {
    if (!(e instanceof ToolError)) console.error(`[mcp] ${tool.name}:`, e);
    const message = e instanceof ToolError ? e.message : `Erro interno: ${e.message}`;
    return { result: { content: [{ type: 'text', text: message }], isError: true } };
  }
}

async function handleMessage(ctx, msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id, -32600, 'Requisição JSON-RPC inválida');
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) return null;

  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: TOOLS.map(publicTool) });
    case 'tools/call': {
      const r = await callTool(ctx, msg.params);
      return r.error ? rpcError(msg.id, ...r.error) : rpcResult(msg.id, r.result);
    }
    case 'resources/list':
      return rpcResult(msg.id, { resources: [] });
    case 'prompts/list':
      return rpcResult(msg.id, { prompts: [] });
    default:
      return rpcError(msg.id, -32601, `Método não suportado: ${msg.method}`);
  }
}

function unauthorized(res) {
  res.set('WWW-Authenticate', 'Bearer realm="gleego-crm", error="invalid_token"');
  return res.status(401).json(rpcError(null, -32001, 'Token inválido ou revogado. Gere um novo em Minha Conta > Ajustes > aba IA > Acesso do Claude ao CRM.'));
}

router.post('/', async (req, res) => {
  try {
    const ctx = await authenticateToken(req);
    if (!ctx) return unauthorized(res);

    const body = req.body;
    if (Array.isArray(body)) {
      const out = (await Promise.all(body.map((m) => handleMessage(ctx, m)))).filter(Boolean);
      return out.length ? res.json(out) : res.status(202).end();
    }
    const out = await handleMessage(ctx, body);
    if (!out) return res.status(202).end();
    res.json(out);
  } catch (error) {
    console.error('[mcp] erro:', error);
    res.status(500).json(rpcError(req.body?.id, -32603, 'Erro interno'));
  }
});

// Sem streaming do servidor para o cliente (sem estado)
router.get('/', (req, res) => res.set('Allow', 'POST').status(405).json(rpcError(null, -32000, 'Use POST')));
router.delete('/', (req, res) => res.status(405).end());

export default router;
