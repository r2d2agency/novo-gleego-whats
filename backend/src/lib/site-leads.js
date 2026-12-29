// Pedidos de teste do site (landing page): onde o card entra, quem é avisado e pedido repetido.
import { query } from '../db.js';
import { logInfo, logError } from '../logger.js';
import { findOrCreateOrgContact, normalizePhone, samePhoneVariants } from './contact-identity.js';
import { getUserConnections } from './user-connections.js';
import * as whatsappProvider from './whatsapp-provider.js';

const KEY = 'site_lead_settings';
export const SITE_SOURCE = 'Site: pedido de teste';
const COMPANY = 'Leads Landing Page';

// Trocável nos testes
let sendWhatsapp = (connection, phone, text) => whatsappProvider.sendMessage(connection, phone, text, 'text', null);
export function setSiteLeadSender(fn) { sendWhatsapp = fn; }

export async function getSiteLeadSettings() {
  const r = await query(`SELECT value FROM system_settings WHERE key = $1`, [KEY]);
  try {
    return JSON.parse(r.rows[0]?.value || '{}') || {};
  } catch {
    return {};
  }
}

/** Empresas em que o superadmin está, com o que dá para escolher em cada uma */
export async function siteLeadOptions(userId) {
  const orgs = (await query(
    `SELECT o.id, o.name FROM organizations o JOIN organization_members om ON om.organization_id = o.id
      WHERE om.user_id = $1 ORDER BY o.name`, [userId])).rows;
  const ids = orgs.map((o) => o.id);
  // O aviso pode sair por qualquer conexão que o superadmin usa, mesmo que ela seja de outra empresa
  const mine = await getUserConnections(userId);
  const [funnels, stages, members, connections] = await Promise.all([
    query(`SELECT id, name, organization_id FROM crm_funnels WHERE organization_id = ANY($1::uuid[]) AND is_active = true ORDER BY created_at`, [ids]),
    query(`SELECT s.id, s.name, s.funnel_id FROM crm_stages s JOIN crm_funnels f ON f.id = s.funnel_id
            WHERE f.organization_id = ANY($1::uuid[]) AND COALESCE(s.is_final, false) = false ORDER BY s.position`, [ids]),
    query(`SELECT u.id, u.name, om.organization_id FROM organization_members om JOIN users u ON u.id = om.user_id
            WHERE om.organization_id = ANY($1::uuid[]) ORDER BY u.name`, [ids]),
    query(`SELECT c.*, o.name AS org_name FROM connections c LEFT JOIN organizations o ON o.id = c.organization_id
            WHERE c.organization_id = ANY($1::uuid[]) OR c.id = ANY($2::uuid[]) OR c.user_id = $3 ORDER BY c.name`, [ids, mine, userId]),
  ]);
  const usable = connections.rows.filter((c) => whatsappProvider.detectProvider(c) !== 'meta_inbox');
  const of = (rows, org) => rows.filter((r) => r.organization_id === org);
  return orgs.map((o) => ({
    id: o.id,
    name: o.name,
    funnels: of(funnels.rows, o.id).map((f) => ({
      id: f.id, name: f.name, stages: stages.rows.filter((s) => s.funnel_id === f.id).map((s) => ({ id: s.id, name: s.name })),
    })),
    members: of(members.rows, o.id).map((m) => ({ id: m.id, name: m.name })),
    // Nunca devolver as chaves da conexão
    connections: usable.map((c) => ({
      id: c.id, name: c.org_name && c.organization_id !== o.id ? `${c.name} · ${c.org_name}` : c.name, phone_number: c.phone_number, status: c.status, official: whatsappProvider.detectProvider(c) === 'meta',
    })),
  }));
}

/** Confere e grava. Devolve { error } ou { settings }. */
export async function saveSiteLeadSettings(userId, body = {}) {
  const org = (await siteLeadOptions(userId)).find((o) => o.id === body.organization_id);
  if (!org) return { error: 'Escolha a empresa que recebe os pedidos' };
  const funnel = org.funnels.find((f) => f.id === body.funnel_id);
  if (!funnel) return { error: 'Escolha o funil' };
  if (!funnel.stages.some((s) => s.id === body.stage_id)) return { error: 'Escolha a etapa' };
  if (!org.members.some((m) => m.id === body.owner_id)) return { error: 'Escolha o responsável' };
  const settings = {
    organization_id: org.id, funnel_id: funnel.id, stage_id: body.stage_id, owner_id: body.owner_id,
    whatsapp_enabled: body.whatsapp_enabled === true, whatsapp_connection_id: null, whatsapp_phone: '',
  };
  if (body.whatsapp_connection_id && org.connections.some((c) => c.id === body.whatsapp_connection_id)) {
    settings.whatsapp_connection_id = body.whatsapp_connection_id;
  }
  settings.whatsapp_phone = normalizePhone(body.whatsapp_phone) || '';
  if (settings.whatsapp_enabled) {
    if (!settings.whatsapp_connection_id) return { error: 'Escolha a conexão que envia o aviso' };
    if (!settings.whatsapp_phone) return { error: 'Informe o WhatsApp que recebe o aviso, com DDD' };
  }
  await query(
    `INSERT INTO system_settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = NOW()`,
    [KEY, JSON.stringify(settings), userId]
  );
  return { settings };
}

/** Destino do card. O que foi escolhido e não existe mais cai no padrão, para nunca perder o pedido. */
async function destination() {
  const s = await getSiteLeadSettings();
  const admins = (await query(
    `SELECT u.id, om.organization_id FROM users u JOIN organization_members om ON om.user_id = u.id
      WHERE u.is_superadmin = true ORDER BY u.created_at, om.created_at`)).rows;
  let organizationId = null;
  if (s.organization_id) {
    organizationId = (await query(`SELECT id FROM organizations WHERE id = $1`, [s.organization_id])).rows[0]?.id || null;
  }
  organizationId = organizationId || admins[0]?.organization_id;
  if (!organizationId) return null;

  const member = s.owner_id && (await query(
    `SELECT user_id FROM organization_members WHERE organization_id = $1 AND user_id = $2`, [organizationId, s.owner_id])).rows[0];
  const ownerId = member?.user_id || admins.find((a) => a.organization_id === organizationId)?.id
    || (await query(`SELECT user_id FROM organization_members WHERE organization_id = $1 ORDER BY (role = 'owner') DESC, created_at LIMIT 1`, [organizationId])).rows[0]?.user_id
    || null;

  let funnelId = (await query(
    `SELECT id FROM crm_funnels WHERE organization_id = $1 AND is_active = true ORDER BY (id = $2::uuid) DESC NULLS LAST, created_at LIMIT 1`,
    [organizationId, s.funnel_id || null])).rows[0]?.id;
  if (!funnelId) {
    funnelId = (await query(
      `INSERT INTO crm_funnels (organization_id, name, description, color)
       VALUES ($1, 'Pedidos do site', 'Pedidos de teste da página do site', '#6366f1') RETURNING id`, [organizationId])).rows[0].id;
    await query(
      `INSERT INTO crm_stages (funnel_id, name, color, position, inactivity_hours, inactivity_color, is_final) VALUES
         ($1, 'Novo Lead', '#3b82f6', 0, 24, '#ef4444', false), ($1, 'Contato Inicial', '#8b5cf6', 1, 48, '#ef4444', false),
         ($1, 'Demonstração', '#f59e0b', 2, 72, '#ef4444', false), ($1, 'Proposta', '#22c55e', 3, 96, '#ef4444', false),
         ($1, 'Fechado', '#10b981', 4, 0, '#22c55e', true)`, [funnelId]);
  }
  let stageId = (await query(
    `SELECT id FROM crm_stages WHERE funnel_id = $1 ORDER BY (id = $2::uuid) DESC NULLS LAST, COALESCE(is_final, false), position LIMIT 1`,
    [funnelId, s.stage_id || null])).rows[0]?.id;
  if (!stageId) {
    stageId = (await query(
      `INSERT INTO crm_stages (funnel_id, name, color, position, inactivity_hours, inactivity_color, is_final)
       VALUES ($1, 'Novo Lead', '#3b82f6', 0, 24, '#ef4444', false) RETURNING id`, [funnelId])).rows[0].id;
  }
  return { settings: s, organizationId, ownerId, funnelId, stageId };
}

const brDate = (d = new Date()) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });

async function store({ name, email, phone }) {
  const dest = await destination();
  if (!dest) throw new Error('Nenhum superadmin em uma empresa para receber o pedido');
  const { organizationId, ownerId } = dest;

  const contact = await findOrCreateOrgContact(organizationId, ownerId, { name, phone });
  await query(
    `UPDATE contacts SET email = COALESCE(NULLIF(email, ''), $2), source = COALESCE(NULLIF(source, ''), $3) WHERE id = $1`,
    [contact.id, email, SITE_SOURCE]);

  // Pedido repetido só reaproveita card ainda aberto. Os antigos não tinham contato: acha pelo número na descrição.
  const open = (await query(
    `SELECT d.id, d.owner_id, d.last_activity_at > NOW() - INTERVAL '10 minutes' AS recent
       FROM crm_deals d JOIN crm_companies co ON co.id = d.company_id
      WHERE d.organization_id = $1 AND d.status = 'open' AND (d.source = $4 OR co.name = $5)
        AND (EXISTS (SELECT 1 FROM crm_deal_contacts dc WHERE dc.deal_id = d.id AND dc.contact_id = $2)
             OR substring(d.description from 'WhatsApp: ([0-9]+)') = ANY($3::text[]))
      ORDER BY d.created_at DESC LIMIT 1`,
    [organizationId, contact.id, samePhoneVariants(phone), SITE_SOURCE, COMPANY])).rows[0];

  let dealId = open?.id;
  if (open) {
    await query(
      `UPDATE crm_deals SET last_activity_at = NOW(), updated_at = NOW(),
              description = CASE WHEN $3 THEN description ELSE COALESCE(description, '') || $2 END WHERE id = $1`,
      [dealId, `\nPediu o teste de novo em ${brDate()} (${email})`, open.recent === true]);
  } else {
    const found = await query(`SELECT id FROM crm_companies WHERE organization_id = $1 AND name = $2 LIMIT 1`, [organizationId, COMPANY]);
    const companyId = found.rows[0]?.id || (await query(
      `INSERT INTO crm_companies (organization_id, name, created_by) VALUES ($1, $2, $3) RETURNING id`, [organizationId, COMPANY, ownerId])).rows[0].id;
    dealId = (await query(
      `INSERT INTO crm_deals (organization_id, funnel_id, stage_id, company_id, title, value, probability, status,
                              description, owner_id, created_by, source)
       VALUES ($1, $2, $3, $4, $5, 0, 10, 'open', $6, $7, $7, $8) RETURNING id`,
      [organizationId, dest.funnelId, dest.stageId, companyId, `Lead: ${name}`,
       `Nome: ${name}\nEmail: ${email}\nWhatsApp: ${phone}\n\nPediu o teste pelo site em ${brDate()}`, ownerId, SITE_SOURCE])).rows[0].id;
  }
  await query(
    `INSERT INTO crm_deal_contacts (deal_id, contact_id, is_primary)
     VALUES ($1, $2, NOT EXISTS (SELECT 1 FROM crm_deal_contacts WHERE deal_id = $1 AND is_primary = true))
     ON CONFLICT (deal_id, contact_id) DO NOTHING`, [dealId, contact.id]);
  if (!open?.recent) {
    await query(`INSERT INTO crm_deal_history (deal_id, user_id, action, to_value, notes) VALUES ($1, $2, $3, $4, $5)`,
      open ? [dealId, null, 'note', null, 'Pediu o teste de novo pelo site'] : [dealId, ownerId, 'created', 'Pedido de teste pelo site', null]);
  }
  // Clique duplo no botão não repete o aviso
  return { dealId, organizationId, repeated: !!open, silent: open?.recent === true, notifyUserId: open?.owner_id || ownerId, settings: dest.settings };
}

// O endereço é público: no máximo 20 avisos por hora no WhatsApp. Os cards entram sempre.
let sent = [];
async function sendNotice(settings, text) {
  const connection = (await query(
    `SELECT * FROM connections WHERE id = $1`, [settings.whatsapp_connection_id])).rows[0];
  if (!connection) throw new Error('A conexão do aviso não existe mais');
  const r = await sendWhatsapp(connection, settings.whatsapp_phone, text);
  if (!r?.success) throw new Error(r?.error || 'O WhatsApp não aceitou o envio');
}

async function notify(lead, { name, email, phone }) {
  const title = lead.repeated ? 'Pediu o teste de novo' : 'Novo pedido de teste';
  if (lead.notifyUserId) {
    try {
      await query(
        `INSERT INTO user_alerts (user_id, type, title, message, metadata) VALUES ($1, 'new_lead', $2, $3, $4)`,
        [lead.notifyUserId, title, `${name} pediu o teste pelo site`,
         JSON.stringify({ deal_id: lead.dealId, source: 'site', lead_name: name, lead_phone: phone, lead_email: email })]);
      const { sendPushToUser } = await import('../routes/push.js');
      await sendPushToUser(lead.notifyUserId, title, `${name} pediu o teste pelo site`, `/crm/negociacoes?deal=${lead.dealId}`, {});
    } catch (e) {
      logError('[site-leads] alert', e);
    }
  }
  if (!lead.settings.whatsapp_enabled) return;
  const hourAgo = Date.now() - 3600000;
  sent = sent.filter((t) => t > hourAgo);
  if (sent.length >= 20) {
    logInfo('[site-leads] whatsapp notice skipped: hourly limit');
    return;
  }
  sent.push(Date.now());
  try {
    await sendNotice(lead.settings, `*${title} pelo site*\n\nNome: ${name}\nWhatsApp: ${phone}\nE-mail: ${email}\n\nO card está em CRM, Negociações.`);
  } catch (e) {
    logError('[site-leads] whatsapp notice', e);
  }
}

let queue = Promise.resolve();
/** Guarda o pedido e avisa. Um de cada vez, para o clique duplo não criar dois cards. */
export function receiveSiteLead(lead) {
  const run = queue.then(() => store(lead));
  queue = run.catch(() => {});
  return run.then((r) => {
    if (!r.silent) notify(r, lead).catch((e) => logError('[site-leads] notify', e));
    return r;
  });
}

export async function testSiteLeadNotice() {
  const s = await getSiteLeadSettings();
  if (!s.whatsapp_enabled) throw new Error('Ligue o aviso por WhatsApp e salve antes de testar');
  await sendNotice(s, '*Teste do Gleego*\n\nOs avisos de pedidos do site vão chegar aqui.');
}
