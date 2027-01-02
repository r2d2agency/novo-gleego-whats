/**
 * Negociação criada pelo agente de IA (ferramenta create_deal), no WhatsApp e na tela de teste.
 * Toda negociação precisa de empresa: usa a do contato e, se ele não tiver, a "Sem empresa".
 */
import { query } from '../db.js';
import { logError, logInfo } from '../logger.js';
import { findOrCreateOrgContact, normalizePhone, samePhoneVariants } from './contact-identity.js';
import { phoneKeySql } from './prospect-carteira.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_COMPANY = 'Sem empresa';

/** "R$ 1.500,00", "1500.5" ou 1500 viram número */
function toValue(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  let s = String(v ?? '').replace(/[^\d.,]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Funil fixado no agente. Null quando ele não fixou ou quando o funil foi excluído ou desativado: aí a IA escolhe. */
async function fixedFunnel(agent, organizationId) {
  const id = agent?.auto_create_deal_funnel_id;
  if (!UUID_RE.test(id || '')) return null;
  const r = await query(
    `SELECT f.id, f.name FROM crm_funnels f
      WHERE f.id = $1 AND f.organization_id = $2 AND f.is_active = true AND EXISTS (SELECT 1 FROM crm_stages s WHERE s.funnel_id = f.id)`,
    [id, organizationId]
  );
  return r.rows[0] || null;
}

/** Ferramenta create_deal. Com funil fixado no agente, a IA nem recebe a escolha de funil e etapa. */
export async function buildDealTool(agent, organizationId) {
  const fixed = await fixedFunnel(agent, organizationId);
  const properties = {
    title: { type: 'string', description: 'Título do negócio' },
    value: { type: 'number', description: 'Valor do negócio em reais' },
    description: { type: 'string', description: 'Descrição do negócio' },
    expected_close_date: { type: 'string', description: 'Data prevista de fechamento (YYYY-MM-DD)' },
  };
  let description = 'Cria um novo negócio/deal no CRM.';
  if (fixed) {
    description += ` O negócio entra sempre no funil "${fixed.name}": não pergunte ao cliente sobre funil ou etapa.`;
  } else {
    const funnels = (await query(
      `SELECT f.id, f.name, json_agg(json_build_object('id', s.id, 'name', s.name) ORDER BY s.position) AS stages
         FROM crm_funnels f JOIN crm_stages s ON s.funnel_id = f.id
        WHERE f.organization_id = $1 AND f.is_active = true GROUP BY f.id, f.name`,
      [organizationId]
    )).rows;
    if (!funnels.length) return null;
    description += ` Funis disponíveis:\n${funnels.map((f) =>
      `- Funil "${f.name}" (id: ${f.id}), etapas: ${f.stages.map((s) => `"${s.name}" (id: ${s.id})`).join(', ')}`).join('\n')}`;
    properties.funnel_id = { type: 'string', description: 'ID do funil' };
    properties.stage_id = { type: 'string', description: 'ID da etapa no funil' };
  }
  return {
    type: 'function',
    function: {
      name: 'create_deal',
      description,
      parameters: { type: 'object', properties, required: fixed ? ['title'] : ['title', 'funnel_id', 'stage_id'] },
    },
  };
}

async function companyFor(organizationId, userId, phone) {
  if (phone) {
    const linked = await query(
      `SELECT company_id FROM crm_prospects
        WHERE organization_id = $1 AND phone_key = ${phoneKeySql('$2::text')} AND company_id IS NOT NULL
        ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
      [organizationId, phone]
    );
    if (linked.rows[0]) return linked.rows[0].company_id;
  }
  const found = await query(
    `SELECT id FROM crm_companies WHERE organization_id = $1 AND name = $2 ORDER BY created_at LIMIT 1`,
    [organizationId, NO_COMPANY]
  );
  if (found.rows[0]) return found.rows[0].id;
  const created = await query(
    `INSERT INTO crm_companies (organization_id, name, created_by) VALUES ($1, $2, $3) RETURNING id`,
    [organizationId, NO_COMPANY, userId || null]
  );
  return created.rows[0].id;
}

/** Igual ao card criado pela tela do CRM: regras de entrada e automação da primeira etapa */
async function startAutomations({ organizationId, dealId, place, phone }) {
  const { emitLeadEvent } = await import('./event-bus.js');
  emitLeadEvent({
    organizationId, dealId, contactPhone: phone, eventType: 'lead_created', source: 'crm',
    payload: { source: 'ai_agent', funnel_id: place.funnel_id, stage_id: place.stage_id },
  }).catch((e) => logError('agent_create_deal.lead_event', e));
  setTimeout(async () => {
    try {
      const { onDealStageChanged } = await import('../crm-automation-scheduler.js');
      await onDealStageChanged(dealId, place.stage_id, organizationId);
    } catch (e) {
      logError('agent_create_deal.stage_automation', e);
    }
  }, 1500);
}

/**
 * Devolve o texto que a IA lê. Sucesso sempre começa com "Negócio".
 * dryRun (tela de teste): confere funil e etapa, mas não grava nada.
 */
export async function createDealFromAgent({ agent = null, organizationId, userId, args = {}, contactPhone = null, contactName = null, dryRun = false }) {
  try {
    const title = String(args.title || '').trim().slice(0, 255);
    if (!title) return 'Erro ao criar negócio: informe o título.';
    // O funil fixado no agente vale mais que o que a IA mandar
    const fixed = await fixedFunnel(agent, organizationId);
    const funnelId = fixed ? fixed.id : args.funnel_id;
    const stageId = fixed ? agent.auto_create_deal_stage_id : args.stage_id;
    const place = UUID_RE.test(funnelId || '') && (await query(
      `SELECT f.id AS funnel_id, f.name AS funnel, s.id AS stage_id, s.name AS stage
         FROM crm_funnels f JOIN crm_stages s ON s.funnel_id = f.id
        WHERE f.id = $1 AND f.organization_id = $2
        ORDER BY (s.id = $3::uuid) DESC NULLS LAST, s.position LIMIT 1`,
      [funnelId, organizationId, UUID_RE.test(stageId || '') ? stageId : null]
    )).rows[0];
    if (!place) return 'Erro ao criar negócio: esse funil não existe. Use um dos ids de funil e etapa da descrição da ferramenta.';
    const value = toValue(args.value);
    const where = `no funil ${place.funnel}, etapa ${place.stage}`;
    if (dryRun) return `Negócio "${title}" (R$ ${value}) seria criado ${where}. Como é um teste, nada foi gravado no CRM.`;

    const phone = contactPhone ? normalizePhone(contactPhone) || null : null;
    let contact = null;
    if (phone) {
      contact = await findOrCreateOrgContact(organizationId, userId, { name: contactName || phone, phone });
      // A IA pode chamar a ferramenta mais de uma vez na mesma conversa
      const repeated = await query(
        `SELECT d.id, d.title FROM crm_deals d
           JOIN crm_deal_contacts dc ON dc.deal_id = d.id JOIN contacts c ON c.id = dc.contact_id
          WHERE d.organization_id = $1 AND d.funnel_id = $2 AND d.status = 'open'
            AND (c.id = $3 OR c.phone = ANY($4::text[])) AND d.created_at > NOW() - INTERVAL '24 hours'
          ORDER BY d.created_at DESC LIMIT 1`,
        [organizationId, place.funnel_id, contact.id, samePhoneVariants(phone)]
      );
      if (repeated.rows[0]) return `Negócio "${repeated.rows[0].title}" já está aberto para este cliente. Não crie outro.`;
    }

    const companyId = await companyFor(organizationId, userId, phone);
    const closeDate = /^\d{4}-\d{2}-\d{2}/.test(args.expected_close_date || '') && !Number.isNaN(Date.parse(args.expected_close_date))
      ? String(args.expected_close_date).slice(0, 10) : null;
    const deal = (await query(
      `INSERT INTO crm_deals (organization_id, funnel_id, stage_id, company_id, title, value, description, expected_close_date, created_by, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
      [organizationId, place.funnel_id, place.stage_id, companyId, title, value, args.description || null, closeDate, userId || null]
    )).rows[0];

    // O card já existe: se algo daqui falhar, a IA não deve tentar criar outro
    try {
      if (contact) {
        await query(
          `INSERT INTO crm_deal_contacts (deal_id, contact_id, is_primary) VALUES ($1, $2, true) ON CONFLICT (deal_id, contact_id) DO NOTHING`,
          [deal.id, contact.id]
        );
      }
      await query(
        `INSERT INTO crm_deal_history (deal_id, user_id, action, to_value, notes) VALUES ($1, $2, 'created', $3, 'Criado pelo agente de IA')`,
        [deal.id, userId || null, title]
      );
      await startAutomations({ organizationId, dealId: deal.id, place, phone });
    } catch (e) {
      logError('agent_create_deal.after', e);
    }
    logInfo('agent_create_deal.created', { dealId: deal.id, organizationId });
    return `Negócio "${title}" criado ${where} (ID: ${deal.id}, R$ ${value})`;
  } catch (error) {
    logError('agent_create_deal.error', error);
    return `Erro ao criar negócio: ${error.message}`;
  }
}
