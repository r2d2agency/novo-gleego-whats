/**
 * Mensagens agendadas no Psico Gleego. A cada minuto, com a chave do agente:
 * informa o resultado das anteriores, busca as vencidas e põe na fila
 * scheduled_messages, que já faz o envio e grava na conversa.
 */
import { query } from '../db.js';
import { logError, logInfo } from '../logger.js';
import { ensureContactConversation } from './crm-conversation.js';
import { renderTemplate } from './crm-welcome-message.js';
import { PSICO_CAPABILITY, TEMPLATE_COLUMNS, callPsico, getAgentSender } from './psico-gleego.js';

const PARALLEL = 5;
const KIND_LABEL = { lembrete: 'o lembrete', confirmacao: 'o pedido de confirmação', cobranca: 'a cobrança' };
let running = false;

const report = (connection, resultados) => callPsico(connection, '/mensagens/resultados', { body: { resultados } });

async function reportFinished(connection) {
  const { rows } = await query(
    `SELECT id, external_ref, status, error_message FROM scheduled_messages
      WHERE external_agent_id = $1 AND external_reported_at IS NULL AND status IN ('sent', 'failed', 'cancelled')
      LIMIT 100`,
    [connection.agent_id]
  );
  if (!rows.length) return;
  await report(connection, rows.map((row) => ({
    id: row.external_ref,
    status: row.status === 'sent' ? 'enviada' : 'falhou',
    erro: row.status === 'cancelled' ? 'Cancelada no Whats Gleego' : row.error_message || undefined,
  })));
  await query('UPDATE scheduled_messages SET external_reported_at = NOW() WHERE id = ANY($1::uuid[])', [rows.map((r) => r.id)]);
}

/** Fora de 24h da última mensagem do contato, o número oficial só envia modelo aprovado. */
async function needsTemplate(sender, conversationId) {
  if (sender.provider !== 'meta') return false;
  const { rows } = await query(
    `SELECT 1 FROM chat_messages WHERE conversation_id = $1 AND from_me = false AND timestamp > NOW() - INTERVAL '24 hours' LIMIT 1`,
    [conversationId]
  );
  return !rows.length;
}

/** Texto do modelo já preenchido, para mostrar na conversa o que o paciente recebeu. */
function templateText(template, params) {
  const body = (template.components || []).find((c) => String(c.type).toUpperCase() === 'BODY')?.text || template.name;
  return `📋 ${body.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => params[`{{${key}}}`] ?? match)}`;
}

async function enqueue(connection, sender, message) {
  if (!sender) throw new Error('O agente não tem número de WhatsApp ligado no Whats Gleego');
  const conversationId = await ensureContactConversation(sender.id, message.telefone, message.nome);
  if (!conversationId) throw new Error('Telefone inválido');

  let template = null;
  if (await needsTemplate(sender, conversationId)) {
    if (message.tipo === 'avulsa') throw new Error('O número oficial da Meta só envia mensagem avulsa a quem falou com a clínica nas últimas 24 horas');
    template = connection[TEMPLATE_COLUMNS[message.tipo]];
    if (!template?.name) {
      throw new Error(`O número oficial da Meta precisa de um modelo aprovado para ${KIND_LABEL[message.tipo] || 'esta mensagem'}. Escolha no agente, no Whats Gleego`);
    }
  }
  const params = template && Object.fromEntries(
    Object.entries(template.params || {}).map(([key, value]) => [key, renderTemplate(value, message.variaveis || {})])
  );
  await query(
    `INSERT INTO scheduled_messages
       (conversation_id, connection_id, content, message_type, scheduled_at, external_ref, external_agent_id,
        template_name, template_language, template_components, template_params)
     VALUES ($1, $2, $3, $4, NOW(), $5, $6, $7, $8, $9, $10)
     ON CONFLICT (external_ref) WHERE external_ref IS NOT NULL DO NOTHING`,
    [
      conversationId, sender.id, template ? templateText(template, params) : message.texto, template ? 'template' : 'text', message.id, connection.agent_id,
      template?.name || null, template?.language || 'pt_BR',
      template ? JSON.stringify(template.components || []) : null, template ? JSON.stringify(params) : null,
    ]
  );
}

async function syncAgent(connection) {
  await reportFinished(connection);
  const { mensagens = [] } = await callPsico(connection, '/mensagens/retirar', { body: {} });
  if (!mensagens.length) return;
  const sender = await getAgentSender(connection.agent_id, connection.organization_id);
  const failed = [];
  for (const message of mensagens) {
    try {
      await enqueue(connection, sender, message);
    } catch (error) {
      failed.push({ id: message.id, status: 'falhou', erro: error.message });
    }
  }
  if (failed.length) await report(connection, failed);
  logInfo('psico_messages.queued', { agentId: connection.agent_id, queued: mensagens.length - failed.length, failed: failed.length });
}

export async function syncPsicoMessages() {
  if (running) return;
  running = true;
  try {
    const { rows } = await query(
      `SELECT p.agent_id, p.organization_id, p.api_url, p.api_key, p.reminder_template, p.confirm_template, p.charge_template
         FROM psico_gleego_connections p JOIN ai_agents a ON a.id = p.agent_id
        WHERE $1 = ANY(a.capabilities::text[])`,
      [PSICO_CAPABILITY]
    );
    for (let i = 0; i < rows.length; i += PARALLEL) {
      await Promise.all(rows.slice(i, i + PARALLEL).map((connection) => syncAgent(connection)
        .catch((error) => logError('psico_messages.sync_error', error, { agentId: connection.agent_id }))));
    }
  } finally {
    running = false;
  }
}
