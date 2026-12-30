import { query, withReportClient } from '../db.js';
import { ALL_CALLS_SQL, dayStart, dayEnd } from './activity-report.js';
import { ensureCardActionsSchema } from './crm-card-actions.js';

/**
 * Resumo mensal por colaborador: ligações/contatos, pós-venda, atualização cadastral, e-mails,
 * propostas em aberto e vendas, com modalidade e origem das vendas.
 * Cada empresa dá um nome às suas etapas e campos, então quais valem fica em
 * crm_monthly_report_settings; sem configuração, vale a sugestão pelos nomes.
 */

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const KNOWN = {
  modality: [[/\bpre[\s-]*pag/, 'Pré-pago'], [/\bpos[\s-]*pag/, 'Pós-pago']],
  origin: [[/\breceptiv/, 'Receptivo'], [/\bativ[oa]/, 'Ativo']],
};
const MISSING = 'Não informado';
// Texto livre: só serve para achar as palavras conhecidas, não para virar categoria
const FREE_TEXT = new Set(['title', 'tags']);

/** "Pós-pago - Ativo" vira Pós-pago na modalidade e Ativo na origem; valor desconhecido fica como está. */
export function classify(kind, source, value) {
  const text = plain(value);
  if (!text) return MISSING;
  const known = KNOWN[kind].find(([re]) => re.test(text));
  if (known) return known[1];
  return FREE_TEXT.has(source) ? MISSING : String(value).trim();
}

async function loadOptions(orgId) {
  const [funnels, stages, fields] = await Promise.all([
    query(`SELECT id, name, is_active FROM crm_funnels WHERE organization_id = $1 ORDER BY is_active DESC, name`, [orgId]),
    query(
      `SELECT s.id, s.name, s.funnel_id, s.is_final FROM crm_stages s JOIN crm_funnels f ON f.id = s.funnel_id
        WHERE f.organization_id = $1 ORDER BY s.position`,
      [orgId]
    ),
    query(
      `SELECT DISTINCT ON (field_name) field_name, field_label FROM crm_custom_fields
        WHERE (organization_id = $1 OR is_global = true) AND entity_type = 'deal' AND COALESCE(is_active, true)
        ORDER BY field_name, organization_id NULLS LAST`,
      [orgId]
    ),
  ]);
  return {
    funnels: funnels.rows.map((f) => ({ ...f, stages: stages.rows.filter((s) => s.funnel_id === f.id).map(({ id, name, is_final }) => ({ id, name, is_final })) })),
    sources: [
      { value: 'lead_source', label: 'Origem da negociação' },
      ...fields.rows.map((f) => ({ value: `field:${f.field_name}`, label: `Campo: ${f.field_label}` })),
      { value: 'tags', label: 'Etiquetas' },
      { value: 'title', label: 'Título da negociação' },
      { value: 'group', label: 'Grupo' },
    ],
  };
}

function suggest({ funnels, sources }) {
  const active = funnels.filter((f) => f.is_active !== false);
  const finishing = (re) => {
    const f = active.find((x) => re.test(plain(x.name)));
    const done = (f?.stages || []).filter((s) => /finaliz|conclu|realizad|atualizad|ganho/.test(plain(s.name)) && !/^nao\b/.test(plain(s.name)));
    return { funnel_id: f?.id || null, stage_ids: done.map((s) => s.id) };
  };
  const post = finishing(/pos[\s-]*vend/);
  const update = finishing(/atualiza/);
  const selling = active.filter((f) => f.id !== post.funnel_id && f.id !== update.funnel_id).flatMap((f) => f.stages);
  const field = (re) => sources.find((s) => s.value.startsWith('field:') && re.test(plain(s.label)))?.value || 'lead_source';
  return {
    post,
    update,
    proposal: { stage_ids: selling.filter((s) => /propost/.test(plain(s.name))).map((s) => s.id), date: 'created' },
    sales: { stage_ids: selling.filter((s) => /^ganh/.test(plain(s.name))).map((s) => s.id) },
    modality: field(/modalidade|pre[\s-]*pag|pos[\s-]*pag/),
    origin: field(/origem|receptiv/),
  };
}

/** Só passa o que existe na organização: etapa apagada sai da conta sem quebrar o relatório. */
function cleanConfig(raw, options, fallback) {
  const funnelIds = new Set(options.funnels.map((f) => f.id));
  const stageFunnel = new Map(options.funnels.flatMap((f) => f.stages.map((s) => [s.id, f.id])));
  const stageIds = (list) => [...new Set(Array.isArray(list) ? list : [])].filter((id) => stageFunnel.has(id));
  const finishing = (c) => {
    const funnelId = funnelIds.has(c?.funnel_id) ? c.funnel_id : null;
    return { funnel_id: funnelId, stage_ids: stageIds(c?.stage_ids).filter((id) => stageFunnel.get(id) === funnelId) };
  };
  const source = (v, def) => (options.sources.some((s) => s.value === v) ? v : def);
  return {
    post: finishing(raw?.post),
    update: finishing(raw?.update),
    proposal: { stage_ids: stageIds(raw?.proposal?.stage_ids), date: raw?.proposal?.date === 'entered' ? 'entered' : 'created' },
    sales: { stage_ids: stageIds(raw?.sales?.stage_ids) },
    modality: source(raw?.modality, fallback.modality),
    origin: source(raw?.origin, fallback.origin),
  };
}

export async function getMonthlySettings(orgId) {
  const options = await loadOptions(orgId);
  const suggestion = suggest(options);
  const saved = await query(`SELECT config FROM crm_monthly_report_settings WHERE organization_id = $1`, [orgId]);
  return {
    options,
    configured: !!saved.rows[0],
    config: saved.rows[0] ? cleanConfig(saved.rows[0].config, options, suggestion) : suggestion,
  };
}

export async function saveMonthlySettings(orgId, userId, raw) {
  const options = await loadOptions(orgId);
  const config = cleanConfig(raw, options, suggest(options));
  await query(
    `INSERT INTO crm_monthly_report_settings (organization_id, config, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (organization_id) DO UPDATE SET config = EXCLUDED.config, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [orgId, JSON.stringify(config), userId]
  );
  return config;
}

const DEAL_FIELDS = `d.id, d.title, d.value, d.owner_id, d.status, d.tags, d.custom_fields, s.name AS stage_name, f.name AS funnel_name,
  c.name AS company_name, ls.name AS lead_source, g.name AS group_name`;
const DEAL_JOINS = `
  LEFT JOIN crm_stages s ON s.id = d.stage_id
  LEFT JOIN crm_funnels f ON f.id = d.funnel_id
  LEFT JOIN crm_companies c ON c.id = d.company_id
  LEFT JOIN crm_lead_sources ls ON ls.id = d.lead_source_id
  LEFT JOIN crm_user_groups g ON g.id = d.group_id`;

// Quando o card entrou nas etapas $4 pela última vez (passar de uma para outra delas não muda a data).
// O histórico guarda o nome da etapa; as automações antigas guardaram o id.
const ENTERED_SQL = `
  LEFT JOIN LATERAL (
    SELECT MIN(h.created_at) AS at FROM crm_deal_history h
     WHERE h.deal_id = d.id AND h.action = 'stage_changed'
       AND h.to_value IN (SELECT v FROM crm_stages x CROSS JOIN LATERAL (VALUES (x.name::text), (x.id::text)) n(v) WHERE x.id = ANY($4::uuid[]))
       AND h.created_at > COALESCE((
         SELECT MAX(o.created_at) FROM crm_deal_history o
          WHERE o.deal_id = d.id AND o.action = 'stage_changed'
            AND o.to_value NOT IN (SELECT v FROM crm_stages x CROSS JOIN LATERAL (VALUES (x.name::text), (x.id::text)) n(v) WHERE x.id = ANY($4::uuid[]))
       ), '-infinity'::timestamptz)
  ) entered ON true`;

// Card fechado: marcado como ganho ou parado numa das etapas $4. Conta uma vez só, na data mais antiga das duas.
const CLOSED_AT = `COALESCE(
  LEAST(CASE WHEN d.status = 'won' THEN d.won_at END, CASE WHEN d.stage_id = ANY($4::uuid[]) THEN entered.at END),
  CASE WHEN d.status = 'won' THEN d.updated_at ELSE d.created_at END)`;

// Venda copiada pela automação para outro funil (cadastro, implantação...) é a mesma venda: conta só
// o card de origem. Se a origem não foi venda (ex.: pré-venda), quem conta é a cópia.
// $4 etapas de venda, $5 funis que não são de venda
const NOT_COPY_OF_SALE = `NOT EXISTS (
  WITH RECURSIVE origin AS (
    SELECT o.id, o.copied_from_deal_id, o.status, o.stage_id, o.funnel_id, 1 AS depth
      FROM crm_deals o WHERE o.id = d.copied_from_deal_id
    UNION ALL
    SELECT o.id, o.copied_from_deal_id, o.status, o.stage_id, o.funnel_id, origin.depth + 1
      FROM crm_deals o JOIN origin ON o.id = origin.copied_from_deal_id WHERE origin.depth < 10
  )
  SELECT 1 FROM origin
   WHERE origin.status IS DISTINCT FROM 'lost' AND NOT (origin.funnel_id = ANY($5::uuid[]))
     AND (origin.status = 'won' OR origin.stage_id = ANY($4::uuid[])))`;

export async function getMonthlyReport({ organizationId, startDate, endDate, onlyUserId = null }) {
  const { config, configured, options } = await getMonthlySettings(organizationId);
  await ensureCardActionsSchema();
  const base = [organizationId, startDate, endDate];
  const inPeriod = (column) => `${column} >= ${dayStart('$2')} AND ${column} < ${dayEnd('$3')}`;

  const data = await withReportClient(async (query) => {
    const closed = (where, stageIds, extra = []) => query(
      `SELECT * FROM (
         SELECT ${DEAL_FIELDS}, ${CLOSED_AT} AS at
           FROM crm_deals d ${DEAL_JOINS} ${ENTERED_SQL}
          WHERE d.organization_id = $1 AND d.status IS DISTINCT FROM 'lost'
            AND (d.status = 'won' OR d.stage_id = ANY($4::uuid[])) AND ${where}
       ) x WHERE ${inPeriod('x.at')} ORDER BY x.at DESC`,
      [...base, stageIds, ...extra]
    );
    const finishing = (c) => (c.funnel_id ? closed('d.funnel_id = $5', c.stage_ids, [c.funnel_id]) : { rows: [] });

    const contacts = await query(
      `SELECT user_id, COUNT(*)::int AS n FROM (
         SELECT cl.user_id FROM ${ALL_CALLS_SQL} cl WHERE cl.organization_id = $1 AND ${inPeriod('cl.created_at')}
         UNION ALL
         SELECT pa.user_id FROM crm_prospect_activities pa
          WHERE pa.organization_id = $1 AND pa.type = 'contact' AND COALESCE(pa.channel, 'other') NOT IN ('call', 'email')
            AND ${inPeriod('pa.created_at')}
       ) x WHERE user_id IS NOT NULL GROUP BY 1`,
      base
    );
    // Aviso automático de etapa sai em nome do responsável, mas não foi ele quem enviou
    const emails = await query(
      `SELECT user_id, COUNT(*)::int AS n FROM (
         SELECT eh.sender_user_id AS user_id FROM email_history eh
          WHERE eh.organization_id = $1 AND eh.status = 'sent' AND eh.context_type IS DISTINCT FROM 'crm_automation' AND ${inPeriod('eh.created_at')}
         UNION ALL
         SELECT pa.user_id FROM crm_prospect_activities pa
          WHERE pa.organization_id = $1 AND pa.type = 'contact' AND pa.channel = 'email' AND ${inPeriod('pa.created_at')}
       ) x WHERE user_id IS NOT NULL GROUP BY 1`,
      base
    );
    const proposalAt = config.proposal.date === 'entered' ? 'COALESCE(entered.at, d.created_at)' : 'd.created_at';
    const proposals = config.proposal.stage_ids.length
      ? await query(
        `SELECT ${DEAL_FIELDS}, ${proposalAt} AS at FROM crm_deals d ${DEAL_JOINS} ${ENTERED_SQL}
          WHERE d.organization_id = $1 AND d.status = 'open' AND d.stage_id = ANY($4::uuid[]) AND ${inPeriod(proposalAt)}
          ORDER BY ${proposalAt} DESC`,
        [...base, config.proposal.stage_ids]
      )
      : { rows: [] };
    const post = await finishing(config.post);
    const update = await finishing(config.update);
    // Pós-venda e atualização marcadas como "Ganho" não são venda
    const sales = await closed(`NOT (d.funnel_id = ANY($5::uuid[])) AND ${NOT_COPY_OF_SALE}`, config.sales.stage_ids,
      [[config.post.funnel_id, config.update.funnel_id].filter(Boolean)]);
    const members = await query(
      `SELECT u.id, u.name FROM organization_members om JOIN users u ON u.id = om.user_id
        WHERE om.organization_id = $1 AND COALESCE(om.is_active, true) ORDER BY u.name`,
      [organizationId]
    );
    const names = await query(
      `SELECT id, name FROM users WHERE id = ANY($1::uuid[])`,
      [[...new Set([...contacts.rows, ...emails.rows].map((r) => r.user_id)
        .concat([proposals, post, update, sales].flatMap((r) => r.rows.map((d) => d.owner_id))))].filter(Boolean)]
    );
    return { contacts, emails, proposals, post, update, sales, members, names };
  });

  const users = new Map();
  const nameOf = new Map([...data.members.rows, ...data.names.rows].map((u) => [u.id, u.name]));
  const user = (id) => {
    const key = id || 'none';
    if (!users.has(key)) {
      users.set(key, { user_id: id || null, name: id ? nameOf.get(id) || 'Usuário removido' : 'Sem responsável', contacts: 0, post: 0, update: 0, emails: 0, proposals: 0, sales: 0 });
    }
    return users.get(key);
  };
  data.members.rows.forEach((m) => user(m.id));
  data.contacts.rows.forEach((r) => { user(r.user_id).contacts = r.n; });
  data.emails.rows.forEach((r) => { user(r.user_id).emails = r.n; });

  const read = (d, source) => {
    if (source === 'lead_source') return d.lead_source;
    if (source === 'tags') return (d.tags || []).join(', ');
    if (source === 'title') return d.title;
    if (source === 'group') return d.group_name;
    const v = d.custom_fields?.[source.slice('field:'.length)];
    return Array.isArray(v) ? v.join(', ') : v;
  };
  const deals = [];
  for (const metric of ['post', 'update', 'proposals', 'sales']) {
    for (const d of data[metric].rows) {
      user(d.owner_id)[metric] += 1;
      deals.push({
        metric, id: d.id, title: d.title, value: Number(d.value) || 0, user_id: d.owner_id, at: d.at,
        stage: d.stage_name, funnel: d.funnel_name, company: d.company_name,
        ...(metric === 'sales' ? {
          modality: classify('modality', config.modality, read(d, config.modality)),
          origin: classify('origin', config.origin, read(d, config.origin)),
        } : {}),
      });
    }
  }

  const totalSales = data.sales.rows.length;
  const rows = [...users.values()].map((u) => ({
    ...u,
    sales_percent: totalSales ? Math.round((u.sales / totalSales) * 1000) / 10 : 0,
    total: u.contacts + u.post + u.update + u.emails + u.proposals,
  })).sort((a, b) => b.total - a.total || b.sales - a.sales || a.name.localeCompare(b.name, 'pt-BR'));

  return {
    startDate, endDate, configured, config, options,
    users: onlyUserId ? rows.filter((r) => r.user_id === onlyUserId) : rows,
    deals: onlyUserId ? deals.filter((d) => d.user_id === onlyUserId) : deals,
  };
}

