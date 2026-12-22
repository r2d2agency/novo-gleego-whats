import { query } from '../db.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Todas as ligações registradas, de qualquer tela: chat, negociação e Carteira.
 * O "Registrar contato → Ligação" da Carteira grava em crm_prospect_activities,
 * e as outras telas em call_logs. Quem lê ligações deve usar esta fonte.
 * `answered`: alguém atendeu.
 */
export const ALL_CALLS_SQL = `(
  SELECT cl.id, cl.organization_id, cl.conversation_id, cl.deal_id, cl.prospect_id, cl.user_id,
         cl.contact_name::text AS contact_name, cl.contact_phone::text AS contact_phone,
         cl.call_type::text AS call_type, cl.outcome::text AS outcome,
         COALESCE(cl.duration_seconds, 0) AS duration_seconds, cl.notes, cl.created_at,
         COALESCE(cl.outcome = 'answered', false) AS answered,
         CASE WHEN cl.prospect_id IS NOT NULL THEN 'carteira' WHEN cl.deal_id IS NOT NULL THEN 'negociacao' ELSE 'chat' END AS origin
    FROM call_logs cl
  UNION ALL
  SELECT pa.id, pa.organization_id, NULL::uuid, pp.converted_deal_id, pa.prospect_id, pa.user_id,
         pp.name::text, pp.phone::text, 'outgoing',
         CASE pa.outcome WHEN 'sem_resposta' THEN 'no_answer' WHEN 'respondeu' THEN 'answered'
              WHEN 'interessado' THEN 'interested' WHEN 'sem_interesse' THEN 'not_interested' ELSE 'other' END,
         0, pa.notes, pa.created_at,
         COALESCE(pa.outcome IN ('respondeu', 'interessado', 'sem_interesse'), false),
         'carteira'
    FROM crm_prospect_activities pa
    JOIN crm_prospects pp ON pp.id = pa.prospect_id
   WHERE pa.type = 'contact' AND pa.channel = 'call'
)`;

/** Início do dia $n e início do dia seguinte, no horário de Brasília. */
export const dayStart = (p) => `(${p}::date::timestamp AT TIME ZONE 'America/Sao_Paulo')`;
export const dayEnd = (p) => `((${p}::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo')`;

export function reportPeriod(q) {
  const br = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const valid = (v) => DATE_RE.test(v || '') && !Number.isNaN(new Date(v).getTime());
  return {
    startDate: valid(q.start_date) ? q.start_date : br(new Date(Date.now() - 29 * 86400000)),
    endDate: valid(q.end_date) ? q.end_date : br(new Date()),
  };
}

// Uma linha por atividade: $1 organização, $2 e $3 período
const ACTIVITIES_SQL = `
  SELECT c.id, c.created_at AS at, c.user_id, 'ligacao' AS kind,
         CASE WHEN c.prospect_id IS NOT NULL THEN 'carteira' WHEN d.funnel_id IS NOT NULL THEN 'funil' ELSE 'outros' END AS area_type,
         CASE WHEN c.prospect_id IS NOT NULL THEN p.carteira_id ELSE d.funnel_id END AS area_id,
         COALESCE(p.name, d.title, c.contact_name, c.contact_phone)::text AS subject,
         COALESCE(p.company_id, d.company_id) AS company_id, c.contact_phone AS phone,
         c.outcome AS detail, c.notes, c.deal_id,
         COALESCE(c.prospect_id::text, c.deal_id::text, c.contact_phone) AS client_key
    FROM ${ALL_CALLS_SQL} c
    LEFT JOIN crm_prospects p ON p.id = c.prospect_id
    LEFT JOIN crm_deals d ON d.id = c.deal_id
   WHERE c.organization_id = $1 AND c.created_at >= ${dayStart('$2')} AND c.created_at < ${dayEnd('$3')}
  UNION ALL
  SELECT a.id, a.created_at, a.user_id,
         CASE WHEN a.type = 'note' THEN 'nota' WHEN a.type = 'converted' THEN 'convertida'
              WHEN a.channel IN ('whatsapp', 'email') THEN a.channel WHEN a.channel = 'meeting' THEN 'reuniao' ELSE 'outro' END,
         'carteira', p.carteira_id, p.name::text, p.company_id, p.phone::text,
         a.outcome, a.notes, p.converted_deal_id, p.id::text
    FROM crm_prospect_activities a
    JOIN crm_prospects p ON p.id = a.prospect_id
   WHERE a.organization_id = $1 AND a.created_at >= ${dayStart('$2')} AND a.created_at < ${dayEnd('$3')}
     AND (a.type IN ('note', 'converted') OR (a.type = 'contact' AND a.channel IS DISTINCT FROM 'call'))
  UNION ALL
  SELECT t.id, t.completed_at, COALESCE(t.completed_by, t.assigned_to), 'tarefa',
         CASE WHEN d.funnel_id IS NOT NULL THEN 'funil' ELSE 'outros' END, d.funnel_id,
         COALESCE(d.title, co.name, t.title)::text, COALESCE(t.company_id, d.company_id), NULL,
         t.type, t.title::text || COALESCE(E'\\n' || NULLIF(t.description, ''), ''), t.deal_id,
         COALESCE(t.deal_id::text, t.company_id::text)
    FROM crm_tasks t
    LEFT JOIN crm_deals d ON d.id = t.deal_id
    LEFT JOIN crm_companies co ON co.id = t.company_id
   WHERE t.organization_id = $1 AND t.status = 'completed'
     AND t.completed_at >= ${dayStart('$2')} AND t.completed_at < ${dayEnd('$3')}
  UNION ALL
  SELECT h.id, h.created_at, h.user_id,
         CASE WHEN h.action = 'note' THEN 'nota' WHEN h.action = 'created' THEN 'criada'
              WHEN h.action = 'stage_changed' THEN 'etapa' WHEN h.to_value = 'won' THEN 'ganha' ELSE 'perdida' END,
         'funil', d.funnel_id, d.title::text, d.company_id, NULL,
         CASE WHEN h.action = 'stage_changed' THEN COALESCE(h.from_value, '?') || ' → ' || COALESCE(h.to_value, '?') END,
         h.notes, d.id, d.id::text
    FROM crm_deal_history h
    JOIN crm_deals d ON d.id = h.deal_id
   WHERE d.organization_id = $1 AND h.user_id IS NOT NULL
     AND h.created_at >= ${dayStart('$2')} AND h.created_at < ${dayEnd('$3')}
     AND (h.action IN ('created', 'stage_changed')
          OR (h.action = 'status_changed' AND h.to_value IN ('won', 'lost'))
          OR (h.action = 'note' AND COALESCE(h.notes, '') NOT LIKE '🎯 Histórico da prospecção%' AND COALESCE(h.notes, '') NOT LIKE '📝 Resumo IA:%'))`;

const MAX_ROWS = 10000;

/**
 * Produtividade por carteira e por funil. `area`: 'carteira', 'funil', 'outros',
 * 'carteira:<id>' ou 'funil:<id>'. Sem `userId`, traz a equipe toda.
 */
export async function getProductivityReport({ organizationId, startDate, endDate, userId = null, area = null }) {
  const params = [organizationId, startDate, endDate];
  const where = [];
  if (userId) {
    params.push(userId);
    where.push(`a.user_id = $${params.length}`);
  }
  const [areaType, areaId] = String(area || '').split(':');
  if (['carteira', 'funil', 'outros'].includes(areaType)) {
    params.push(areaType);
    where.push(`a.area_type = $${params.length}`);
    if (UUID_RE.test(areaId || '')) {
      params.push(areaId);
      where.push(`a.area_id = $${params.length}`);
    }
  }
  const from = `FROM (${ACTIVITIES_SQL}) a
    LEFT JOIN users u ON u.id = a.user_id
    LEFT JOIN crm_funnels f ON f.id = a.area_id AND a.area_type = 'funil'
    LEFT JOIN crm_carteiras k ON k.id = a.area_id AND a.area_type = 'carteira'
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const areaName = `COALESCE(f.name, k.name, CASE a.area_type WHEN 'carteira' THEN 'Geral' WHEN 'funil' THEN 'Funil' ELSE 'Fora dos funis' END)::text`;

  const [counts, clients, rows] = await Promise.all([
    query(
      `SELECT a.area_type, a.area_id, ${areaName} AS area_name, a.user_id, u.name AS user_name, a.kind, COUNT(*)::int AS total
       ${from} GROUP BY 1, 2, 3, 4, 5, 6`,
      params
    ),
    query(
      `SELECT a.area_type, a.area_id, COUNT(DISTINCT a.client_key)::int AS clients ${from} GROUP BY 1, 2`,
      params
    ),
    query(
      `SELECT a.id, a.at, a.kind, a.area_type, ${areaName} AS area_name, u.name AS user_name, a.subject, co.name AS company_name,
              a.phone, a.detail, a.notes, a.deal_id
       ${from.replace('LEFT JOIN users u', 'LEFT JOIN crm_companies co ON co.id = a.company_id LEFT JOIN users u')}
       ORDER BY a.at DESC LIMIT ${MAX_ROWS}`,
      params
    ),
  ]);

  const areas = new Map();
  for (const r of counts.rows) {
    const key = `${r.area_type}:${r.area_id || ''}`;
    if (!areas.has(key)) {
      const c = clients.rows.find((x) => x.area_type === r.area_type && x.area_id === r.area_id);
      areas.set(key, { key, type: r.area_type, name: r.area_name, clients: c?.clients || 0, total: 0, totals: {}, users: new Map() });
    }
    const a = areas.get(key);
    const uk = r.user_id || '';
    if (!a.users.has(uk)) a.users.set(uk, { user_id: r.user_id, name: r.user_name || 'Automático / sem usuário', total: 0, totals: {} });
    for (const t of [a, a.users.get(uk)]) {
      t.total += r.total;
      t.totals[r.kind] = (t.totals[r.kind] || 0) + r.total;
    }
  }
  const order = { carteira: 0, funil: 1, outros: 2 };
  const total = counts.rows.reduce((n, r) => n + r.total, 0);
  return {
    period: { start_date: startDate, end_date: endDate },
    total,
    areas: [...areas.values()]
      .map((a) => ({ ...a, users: [...a.users.values()].sort((x, y) => y.total - x.total) }))
      .sort((x, y) => order[x.type] - order[y.type] || x.name.localeCompare(y.name, 'pt-BR')),
    rows: rows.rows,
    truncated: total > rows.rows.length,
  };
}
