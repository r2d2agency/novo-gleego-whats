import { query } from '../db.js';
import { logError, logInfo } from '../logger.js';
import * as whatsappProvider from './whatsapp-provider.js';
import { toWhatsAppNumber } from './crm-welcome-message.js';

/**
 * Novidades do card para o cliente do portal de tarefas.
 * Marca o card ("tem algo novo para você") e, se o quadro tiver aviso por WhatsApp ligado,
 * manda uma mensagem curta com o link. No máximo um aviso por card a cada 10 minutos,
 * salvo pedidos de aprovação, que sempre avisam.
 */
const THROTTLE_MS = 10 * 60 * 1000;

let sender = (connection, phone, text) => whatsappProvider.sendMessage(connection, phone, text, 'text');
/** Para testes */
export function setClientEventSender(fn) { sender = fn; }

export async function recordClientEvent(cardId, text, { force = false } = {}) {
  try {
    const r = await query(
      `SELECT tc.id, tc.title, tc.client_visible, tc.client_notified_at, col.client_visible AS column_visible,
              b.id AS board_id, b.organization_id, b.client_portal_enabled, b.client_portal_token, b.client_portal_origin,
              b.client_notify_enabled, b.client_whatsapp, b.client_notify_connection_id, b.client_name
         FROM task_cards tc
         JOIN task_boards b ON b.id = tc.board_id
         JOIN task_board_columns col ON col.id = tc.column_id
        WHERE tc.id = $1`,
      [cardId]
    );
    const c = r.rows[0];
    if (!c || !c.client_portal_enabled || c.client_visible === false || c.column_visible === false) return { skipped: 'not_visible' };

    await query(`UPDATE task_cards SET client_event_at = NOW(), client_event = $2 WHERE id = $1`, [cardId, String(text).slice(0, 255)]);

    if (!c.client_notify_enabled || !c.client_whatsapp || !c.client_notify_connection_id) return { marked: true };
    const last = c.client_notified_at ? new Date(c.client_notified_at).getTime() : 0;
    if (!force && Date.now() - last < THROTTLE_MS) return { marked: true, throttled: true };

    const conn = await query(
      `SELECT * FROM connections WHERE id = $1 AND organization_id = $2 AND status = 'connected'`,
      [c.client_notify_connection_id, c.organization_id]
    );
    const connection = conn.rows[0];
    if (!connection) return { marked: true, skipped: 'connection_offline' };
    if (whatsappProvider.detectProvider(connection) === 'meta') return { marked: true, skipped: 'meta_needs_template' };

    const link = c.client_portal_origin && c.client_portal_token ? `${c.client_portal_origin}/t/${c.client_portal_token}` : '';
    const msg = [
      `Olá${c.client_name ? `, ${c.client_name}` : ''}! Novidade no seu pedido *${c.title}*: ${text}.`,
      link ? `Veja aqui: ${link}` : null,
    ].filter(Boolean).join('\n');

    await query(`UPDATE task_cards SET client_notified_at = NOW() WHERE id = $1`, [cardId]);
    const phones = String(c.client_whatsapp).split(/[,;\n]/).map((p) => toWhatsAppNumber(p.trim())).filter((p) => p.length >= 10 && p.length <= 15);
    const sent = [];
    for (const phone of phones.slice(0, 5)) {
      try {
        await sender(connection, phone, msg);
        sent.push(phone);
      } catch (e) {
        logError('[task-client-events] envio WhatsApp', e);
      }
    }
    logInfo('[task-client-events] aviso enviado', { card_id: cardId, sent: sent.length });
    return { marked: true, sent };
  } catch (e) {
    logError('[task-client-events] falha', e);
    return { error: e.message };
  }
}
