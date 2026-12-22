// Conversas acompanhadas pelo Supervisor IA. A tabela conversations não guarda a
// organização, as etiquetas nem as datas de última mensagem: elas vêm da conexão,
// de conversation_tag_links e de chat_messages.
// $1 = organização, $2 = nomes das etiquetas. Fora as que já têm negociação aberta.
export const MONITORED_CONVERSATIONS_SQL = `
  SELECT conv.id, conv.contact_name, conv.contact_phone, conv.remote_jid, conv.assigned_to, conv.created_at,
         cn.organization_id, m.last_seller_message_at, m.last_customer_message_at
    FROM conversations conv
    JOIN connections cn ON cn.id = conv.connection_id
    LEFT JOIN LATERAL (
      SELECT MAX(cm.timestamp) FILTER (WHERE cm.from_me) AS last_seller_message_at,
             MAX(cm.timestamp) FILTER (WHERE NOT COALESCE(cm.from_me, false)) AS last_customer_message_at
        FROM chat_messages cm
       WHERE cm.conversation_id = conv.id AND COALESCE(cm.message_type, 'text') <> 'system'
    ) m ON true
   WHERE cn.organization_id = $1
     AND COALESCE(conv.is_archived, false) = false
     AND EXISTS (
       SELECT 1 FROM conversation_tag_links l
         JOIN conversation_tags t ON t.id = l.tag_id
        WHERE l.conversation_id = conv.id AND t.name = ANY($2::text[])
     )
     AND NOT EXISTS (
       SELECT 1 FROM crm_deals d
         JOIN crm_deal_contacts dc ON dc.deal_id = d.id
         JOIN contacts ct ON ct.id = dc.contact_id
        WHERE d.organization_id = $1 AND d.status = 'open'
          AND length(regexp_replace(COALESCE(ct.phone, ''), '[^0-9]', '', 'g')) >= 8
          AND right(regexp_replace(ct.phone, '[^0-9]', '', 'g'), 8) = right(regexp_replace(COALESCE(conv.contact_phone, ''), '[^0-9]', '', 'g'), 8)
     )`;
