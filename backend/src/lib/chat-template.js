// Envio de template da Meta por uma pessoa da equipe (chat e card da negociação).
import { query } from '../db.js';
import { sendMetaTemplate } from './meta-template-send.js';
import { ensureContactConversation } from './crm-conversation.js';
import { toWhatsAppNumber } from './crm-welcome-message.js';

/** Número da conversa; quando o telefone salvo está sem o DDI, usa o do WhatsApp. */
export function conversationNumber({ contact_phone, remote_jid }) {
  const phone = String(contact_phone || '').replace(/\D/g, '');
  const [user, server] = String(remote_jid || '').split('@');
  const jid = server === 's.whatsapp.net' ? user.replace(/\D/g, '') : '';
  return jid.length > phone.length && jid.endsWith(phone) ? jid : phone || jid;
}

/** JSONB já chega como objeto; aceita também texto. */
export function asJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value) ?? fallback; } catch { return fallback; }
}

/** Conexão Meta que o usuário acessa, pronta para enviar. */
export async function getMetaConnection(connectionId, connectionIds) {
  if (!connectionIds.includes(connectionId)) throw badRequest('Conexão não encontrada', 404);
  const connection = (await query(`SELECT * FROM connections WHERE id = $1`, [connectionId])).rows[0];
  if (connection?.provider !== 'meta') throw badRequest('Templates só podem ser enviados em conexões Meta');
  if (!connection.meta_token || !connection.meta_phone_number_id) throw badRequest('Token ou Phone Number ID não configurados');
  return connection;
}

/**
 * Card e contato vinculado para envio pela negociação.
 * O telefone vem do banco: a tela só diz qual é o contato.
 */
export async function getDealContact(dealId, contactId, organizationId) {
  const row = (await query(
    `SELECT d.id AS deal_id, c.id AS contact_id, c.name, c.phone, c.email, co.name AS company
       FROM crm_deals d
       JOIN crm_deal_contacts dc ON dc.deal_id = d.id
       JOIN contacts c ON c.id = dc.contact_id
       LEFT JOIN crm_companies co ON co.id = d.company_id
      WHERE d.id = $1 AND d.organization_id = $2 AND ($3::uuid IS NULL OR c.id = $3::uuid)
      ORDER BY dc.is_primary DESC NULLS LAST
      LIMIT 1`,
    [dealId, organizationId, contactId || null]
  )).rows[0];
  if (!row) throw badRequest('Contato não encontrado nesta negociação', 404);
  if (!String(row.phone || '').replace(/\D/g, '')) throw badRequest('O contato da negociação está sem telefone');
  return row;
}

export function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status, expose: true });
}

/**
 * Envia o template e grava na conversa em nome de quem enviou.
 * Sem `conversationId`, usa a conversa do contato nesta conexão ou cria uma,
 * só depois que a Meta aceita o envio.
 */
export async function sendTemplateAsUser({
  connection, conversationId = null, phone, contact, template, userId, claim,
}) {
  const { metaMessageId, readable } = await sendMetaTemplate({
    metaToken: connection.meta_token,
    metaPhoneNumberId: connection.meta_phone_number_id,
    toPhone: conversationId ? phone : toWhatsAppNumber(phone),
    templateName: template.name,
    language: template.language,
    components: template.components || [],
    paramValues: template.params || {},
    contact,
  });

  const convId = conversationId || await ensureContactConversation(connection.id, phone, contact.name);
  const message = (await query(
    `INSERT INTO chat_messages
       (conversation_id, message_id, from_me, sender_id, content, message_type, status, timestamp)
     VALUES ($1, $2, true, $3, $4, 'text', 'sent', NOW())
     RETURNING *, (SELECT name FROM users WHERE id = $3) AS sender_name`,
    [convId, metaMessageId, userId, `📋 ${readable}`]
  )).rows[0];

  await query(
    `UPDATE conversations
        SET last_message_at = NOW(), updated_at = NOW(),
            attendance_status = CASE WHEN attendance_status = 'waiting' THEN 'attending' ELSE attendance_status END,
            accepted_by = CASE WHEN attendance_status = 'waiting' THEN $2::uuid ELSE accepted_by END,
            accepted_at = CASE WHEN attendance_status = 'waiting' THEN NOW() ELSE accepted_at END,
            assigned_to = CASE
              WHEN attendance_status = 'waiting' THEN $2::uuid
              WHEN $3::boolean THEN COALESCE(assigned_to, $2::uuid)
              ELSE assigned_to END
      WHERE id = $1`,
    [convId, userId, claim]
  );
  return message;
}
