/**
 * Recuperação de leads: mensagem no WhatsApp para quem deu nome e WhatsApp em um fluxo externo e não terminou.
 * Config no formulário (external_forms.recovery):
 *   { enabled, connection_id, link_base, start, end, since, steps: [{ every, unit, minutes, text, template }] }
 * text vale na UAZAPI; template (aprovado) vale na Meta. since: cadastros parados antes dele não recebem nada.
 */
import { query } from '../db.js';
import { logInfo, logError } from '../logger.js';
import * as whatsappProvider from './whatsapp-provider.js';
import { persistChatMessage, renderTemplate, sendCrmTemplate, toWhatsAppNumber } from './crm-welcome-message.js';
import { findReplySince } from './crm-conversation.js';
import { isFollowupHour, stepMinutes } from './agent-followup.js';

const MAX_STEPS = 3;
/** Mensagem que ficou parada mais que isso (servidor fora, conexão caída) não é mais enviada */
const STALE = `INTERVAL '72 hours'`;
/** Por minuto e por conexão, para não parecer disparo em massa */
const PER_CONNECTION = 5;

const UNITS = ['minutes', 'hours', 'days'];
const hour = (v, fallback) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : fallback);
const uuid = (v) => (/^[0-9a-f-]{36}$/i.test(v || '') ? v : null);
const origin = (v) => {
  try {
    const url = new URL(v);
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : null;
  } catch { return null; }
};

export function normalizeRecovery(input) {
  const c = (typeof input === 'string' ? JSON.parse(input || '{}') : input) || {};
  const steps = (Array.isArray(c.steps) ? c.steps : []).slice(0, MAX_STEPS).map((s) => {
    const step = { every: Math.max(1, parseInt(s?.every, 10) || 1), unit: UNITS.includes(s?.unit) ? s.unit : 'minutes' };
    return {
      ...step,
      minutes: stepMinutes(step),
      text: String(s?.text || '').trim().slice(0, 1000),
      template: s?.template?.name ? s.template : null,
    };
  }).filter((s) => s.text || s.template);
  return {
    enabled: c.enabled === true && steps.length > 0 && !!uuid(c.connection_id),
    connection_id: uuid(c.connection_id),
    link_base: origin(c.link_base),
    start: hour(c.start, '08:00'),
    end: hour(c.end, '20:00'),
    since: c.since || null,
    steps,
  };
}

/** Ao salvar: só começa a contar de novo quando a regra é ligada, para não acordar cadastros antigos. */
export function recoveryToSave(input, current) {
  const next = normalizeRecovery(input);
  const before = normalizeRecovery(current);
  return { ...next, since: next.enabled && before.enabled && before.since ? before.since : new Date().toISOString() };
}

/** O formulário é público: só letras entram na mensagem, para ninguém usar o nome para mandar link ou propaganda. */
const cleanName = (value) => (/[\d/@:]|www|\.\w/i.test(value || '')
  ? ''
  : String(value || '').replace(/[^\p{L}\p{M}' -]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60));

/** Mensagem ao terminar o cadastro: { type: none|flow|text|template, connection_mode: fixed|seller, text, template } */
export function normalizeOnFinish(input) {
  const c = typeof input === 'string' ? JSON.parse(input || 'null') : input;
  if (!c || typeof c !== 'object') return null;
  return {
    type: ['flow', 'text', 'template'].includes(c.type) ? c.type : 'none',
    connection_mode: c.connection_mode === 'seller' ? 'seller' : 'fixed',
    text: String(c.text || '').trim().slice(0, 1000),
    template: c.template?.name ? c.template : null,
  };
}

/** Motivo para não dar para enviar por esta conexão, ou null */
export function messageProblem(connection, { text, template }) {
  if (!connection) return 'Nenhuma conexão de WhatsApp disponível para este envio';
  const isMeta = whatsappProvider.detectProvider(connection) === 'meta';
  if (!isMeta && connection.status !== 'connected') return 'A conexão de WhatsApp está desconectada';
  if (isMeta && !template) return 'Na conexão oficial da Meta, escolha um template aprovado';
  if (!isMeta && !text) return 'Escreva o texto da mensagem';
  return null;
}

/** Envia texto (UAZAPI) ou template (Meta) e grava no chat. Devolve o id da conversa ou lança o motivo. */
export async function sendFormMessage({ connection, phone, rawName, formName, text, template, link = '' }) {
  const name = cleanName(rawName);
  const vars = { nome: name, name, primeiro_nome: name.split(' ')[0], formulario: formName, link };
  // Sem nome aproveitável: "Oi, !" vira "Oi!"
  let content = renderTemplate(text, vars).replace(/,?\s+([!?,.])/g, '$1');
  let messageId;
  if (whatsappProvider.detectProvider(connection) === 'meta') {
    const sent = await sendCrmTemplate({ connection, phone, template, vars, contact: { name, phone } });
    content = `📋 ${sent.readable}`;
    messageId = sent.metaMessageId;
  } else {
    const sent = await whatsappProvider.sendMessage(connection, toWhatsAppNumber(phone), content, 'text', null);
    if (!sent?.success && !sent?.messageId) throw new Error(sent?.error || 'O WhatsApp não aceitou o envio');
    messageId = sent.messageId;
  }
  return persistChatMessage({ connectionId: connection.id, phone, contactName: name, content, externalMessageId: messageId });
}

/** Quem já terminou por outro acesso, ou já virou lead, não precisa ser recuperado */
export const NOT_LEAD_YET = `s.deal_id IS NULL AND s.prospect_id IS NULL AND NOT EXISTS (
  SELECT 1 FROM external_form_submissions done
   WHERE done.form_id = s.form_id AND done.phone = s.phone AND done.id <> s.id
     AND (NOT COALESCE(done.is_partial, false) OR done.deal_id IS NOT NULL OR done.prospect_id IS NOT NULL)
     AND done.created_at > NOW() - INTERVAL '30 days')`;

export const NEXT_AT = `GREATEST(s.updated_at, s.recovery_at)
  + (f.recovery->'steps'->s.recovery_step->>'minutes')::int * INTERVAL '1 minute'`;

/**
 * Envia a próxima mensagem. Devolve { ok } ou { error } com o motivo em português.
 * row: cadastro com form_name, slug e recovery do formulário.
 */
export async function sendRecovery(row) {
  const config = normalizeRecovery(row.recovery);
  const step = config.steps[Math.min(row.recovery_step, config.steps.length - 1)];
  if (!step) return { error: 'Escreva a mensagem em Fluxos Externos > Ações > Mensagem de recuperação' };

  const connection = (await query(
    `SELECT * FROM connections WHERE id = $1 AND organization_id = $2`,
    [config.connection_id, row.organization_id]
  )).rows[0];
  const problem = messageProblem(connection, step);
  if (problem) return { error: problem };
  const link = config.link_base ? `${config.link_base}/f/${row.slug}?c=${row.partial_token}` : '';

  // Reserva o envio: dois processos não mandam a mesma mensagem, e quem acabou de terminar não recebe
  const claimed = await query(
    `UPDATE external_form_submissions SET recovery_step = recovery_step + 1, recovery_at = NOW(), recovery_error = NULL
      WHERE id = $1 AND is_partial AND recovery_step = $2 AND deal_id IS NULL AND prospect_id IS NULL
      RETURNING id`,
    [row.id, row.recovery_step]
  );
  if (claimed.rows.length === 0) return { error: 'Este cadastro mudou agora há pouco. Atualize a tela' };

  try {
    const conversationId = await sendFormMessage({
      connection, phone: row.phone, rawName: row.name, formName: row.form_name, text: step.text, template: step.template, link,
    });
    await query(
      `UPDATE external_form_submissions SET recovery_conversation_id = $2,
         recovery_status = CASE WHEN recovery_status = 'error' THEN NULL ELSE recovery_status END
       WHERE id = $1`,
      [row.id, conversationId]
    );
    logInfo('form_recovery.sent', { submissionId: row.id, step: row.recovery_step + 1 });
    return { ok: true };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    await query(
      `UPDATE external_form_submissions
          SET recovery_step = $2, recovery_at = $3, recovery_status = 'error', recovery_error = $4 WHERE id = $1`,
      [row.id, row.recovery_step, row.recovery_at, message]
    );
    logError('form_recovery.send_error', error, { submissionId: row.id });
    return { error: message };
  }
}

let running = false;

/** A cada minuto: marca quem respondeu e manda as mensagens que venceram. */
export async function processRecoveries() {
  if (running) return 0;
  running = true;
  let sent = 0;
  try {
    await query(
      `UPDATE external_form_submissions s SET recovery_status = 'replied'
        WHERE s.is_partial AND s.recovery_step > 0 AND s.recovery_status IS NULL
          AND s.recovery_at > NOW() - INTERVAL '30 days'
          AND EXISTS (SELECT 1 FROM chat_messages m
                       WHERE m.conversation_id = s.recovery_conversation_id AND m.from_me = false AND m.timestamp > s.recovery_at)`
    );
    const due = await query(
      `SELECT s.*, f.name AS form_name, f.slug, f.recovery
         FROM external_form_submissions s
         JOIN external_forms f ON f.id = s.form_id
        WHERE s.is_partial AND s.recovery_status IS NULL
          AND f.is_active AND f.save_partial AND f.recovery->>'enabled' = 'true'
          AND (s.recovery_step > 0 OR s.updated_at >= (f.recovery->>'since')::timestamptz)
          AND ${NEXT_AT} <= NOW() AND ${NEXT_AT} > NOW() - ${STALE}
          AND ${NOT_LEAD_YET}
        ORDER BY s.updated_at LIMIT 500`
    );
    const perConnection = new Map();
    for (const row of due.rows) {
      const config = normalizeRecovery(row.recovery);
      const used = perConnection.get(config.connection_id) || 0;
      if (used >= PER_CONNECTION || !isFollowupHour(config)) continue;
      try {
        // Pode ter respondido em outra conexão da empresa
        if (row.recovery_step > 0 && await findReplySince(row.organization_id, row.phone, row.recovery_at)) {
          await query(`UPDATE external_form_submissions SET recovery_status = 'replied' WHERE id = $1`, [row.id]);
          continue;
        }
        const result = await sendRecovery(row);
        if (result.ok) {
          sent++;
          perConnection.set(config.connection_id, used + 1);
        } else {
          await query(`UPDATE external_form_submissions SET recovery_error = $2 WHERE id = $1 AND is_partial`, [row.id, result.error]);
        }
      } catch (error) {
        logError('form_recovery.row_error', error, { submissionId: row.id });
      }
    }
  } finally {
    running = false;
  }
  return sent;
}
