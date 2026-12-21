import { query } from '../db.js';

const TZ = 'America/Sao_Paulo';

/**
 * Atendimentos e mensagens da IA num período (datas YYYY-MM-DD, inclusive, horário de Brasília).
 *
 * Tudo sai das sessões e mensagens gravadas, então vale também para o passado:
 * - atendimento = sessão em que a IA respondeu ou transferiu dentro do período;
 * - ao assumir uma conversa, a IA copia o histórico do chat (até 30 mensagens) para dentro da
 *   sessão. Essas cópias são as primeiras linhas da sessão e não contam como mensagem trocada.
 */
export async function getAgentReport({ organizationId, agentId = null, start, end }) {
  const params = [organizationId, agentId, start, end];
  const result = await query(
    `WITH period AS (
       SELECT ($3::date)::timestamp AT TIME ZONE '${TZ}' AS t0,
              ($4::date + 1)::timestamp AT TIME ZONE '${TZ}' AS t1
     ),
     sess AS (
       SELECT s.id, s.agent_id, s.contact_phone, s.conversation_id, s.started_at,
              (COALESCE(s.handoff_requested, false) AND s.handoff_at >= p.t0 AND s.handoff_at < p.t1) AS handed_off,
              s.handoff_at,
              (COALESCE(s.human_takeover, false) AND s.human_takeover_at >= p.t0 AND s.human_takeover_at < p.t1) AS taken_over,
              CASE WHEN s.started_via = 'manual' THEN GREATEST(COALESCE(a.context_window, 10), 30) ELSE 30 END AS seed_limit
         FROM ai_agent_sessions s
         JOIN ai_agents a ON a.id = s.agent_id
        CROSS JOIN period p
        WHERE a.organization_id = $1
          AND ($2::uuid IS NULL OR s.agent_id = $2::uuid)
          AND s.started_at < p.t1
          AND ((s.handoff_at >= p.t0 AND s.handoff_at < p.t1)
               OR EXISTS (SELECT 1 FROM ai_agent_messages m
                           WHERE m.session_id = s.id AND m.created_at >= p.t0 AND m.created_at < p.t1))
     ),
     msgs AS (
       SELECT x.session_id, x.role, x.created_at
         FROM (
           SELECT m.session_id, m.role, m.created_at,
                  ROW_NUMBER() OVER (PARTITION BY m.session_id ORDER BY m.created_at, m.id) AS rn
             FROM ai_agent_messages m
             JOIN sess ON sess.id = m.session_id
         ) x
         JOIN (
           SELECT sess.id,
                  (SELECT COUNT(*) FROM (
                     SELECT 1 FROM chat_messages cm
                      WHERE cm.conversation_id = sess.conversation_id
                        AND cm.content IS NOT NULL AND cm.content <> ''
                        AND COALESCE(cm.is_deleted, false) = false
                        AND cm.created_at <= sess.started_at
                      LIMIT sess.seed_limit
                   ) c) AS seeds
             FROM sess
         ) sd ON sd.id = x.session_id
        CROSS JOIN period p
        WHERE x.rn > sd.seeds
          AND x.role IN ('user', 'assistant')
          AND x.created_at >= p.t0 AND x.created_at < p.t1
     ),
     att AS (
       SELECT sess.* FROM sess
        WHERE sess.handed_off
           OR EXISTS (SELECT 1 FROM msgs WHERE msgs.session_id = sess.id AND msgs.role = 'assistant')
     ),
     events AS (
       SELECT msgs.session_id, (msgs.created_at AT TIME ZONE '${TZ}')::date AS day, msgs.role
         FROM msgs JOIN att ON att.id = msgs.session_id
       UNION ALL
       SELECT id, (handoff_at AT TIME ZONE '${TZ}')::date, 'handoff' FROM att WHERE handed_off
     )
     SELECT
       (SELECT json_build_object(
          'attendances', COUNT(*),
          'contacts', COUNT(DISTINCT contact_phone),
          'handoffs', COUNT(*) FILTER (WHERE handed_off),
          'takeovers', COUNT(*) FILTER (WHERE taken_over AND NOT handed_off),
          'ai_only', COUNT(*) FILTER (WHERE NOT handed_off AND NOT taken_over)
        ) FROM att) AS totals,
       (SELECT json_build_object(
          'customer', COUNT(*) FILTER (WHERE role = 'user'),
          'ai', COUNT(*) FILTER (WHERE role = 'assistant')
        ) FROM events) AS messages,
       (SELECT COALESCE(json_agg(d ORDER BY d.day), '[]'::json) FROM (
          SELECT to_char(g, 'YYYY-MM-DD') AS day,
                 COUNT(DISTINCT e.session_id) FILTER (WHERE e.role IN ('assistant', 'handoff')) AS attendances,
                 COUNT(e.role) FILTER (WHERE e.role = 'user') AS customer,
                 COUNT(e.role) FILTER (WHERE e.role = 'assistant') AS ai
            FROM generate_series($3::date, $4::date, interval '1 day') g
            LEFT JOIN events e ON e.day = g::date
           GROUP BY g
        ) d) AS daily`,
    params
  );

  const { totals, messages, daily } = result.rows[0];

  // Resultados que a IA registra dia a dia (reuniões, negociações, leads, tempo de resposta)
  const extra = await query(
    `SELECT COALESCE(SUM(st.deals_created), 0)::int AS deals_created,
            COALESCE(SUM(st.meetings_scheduled), 0)::int AS meetings_scheduled,
            COALESCE(SUM(st.leads_qualified), 0)::int AS leads_qualified,
            COALESCE(SUM(st.total_tokens_used), 0)::bigint::text AS tokens
       FROM ai_agent_stats st JOIN ai_agents a ON a.id = st.agent_id
      WHERE a.organization_id = $1 AND ($2::uuid IS NULL OR st.agent_id = $2::uuid)
        AND st.date BETWEEN $3::date AND $4::date`,
    params
  );
  const x = extra.rows[0];

  return {
    start,
    end,
    ...totals,
    messages: { ...messages, total: messages.customer + messages.ai },
    daily,
    deals_created: x.deals_created,
    meetings_scheduled: x.meetings_scheduled,
    leads_qualified: x.leads_qualified,
    tokens: Number(x.tokens),
  };
}
