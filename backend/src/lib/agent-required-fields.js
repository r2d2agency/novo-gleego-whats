/**
 * Campos obrigatórios do agente de IA: o que ele precisa perguntar antes de seguir
 * ou transferir. Quem cobra é o sistema: enquanto faltar dado, a ferramenta é barrada.
 */
import { query } from '../db.js';
import { logInfo } from '../logger.js';

export const SAVE_DATA_TOOL = 'save_customer_data';
const TRANSFER_TOOLS = ['transfer_to_human', 'transfer_to_agent'];
const DEFAULT_MAX_ATTEMPTS = 3;
const ATTEMPTS_KEY = '_tentativas';

const normalize = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const parseJson = (value, fallback) => {
  if (typeof value !== 'string') return value ?? fallback;
  try { return JSON.parse(value) ?? fallback; } catch { return fallback; }
};

/** Campos válidos: { name, question, type, options[], before: 'transfer' | 'advance' } */
export function parseRequiredFields(value) {
  const list = parseJson(value, []);
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.filter((f) => f && String(f.name || '').trim()).map((f) => ({
    name: String(f.name).trim(),
    question: String(f.question || '').trim() || `Qual é ${String(f.name).trim()}?`,
    type: f.type || 'text',
    options: Array.isArray(f.options) ? f.options.map((o) => String(o).trim()).filter(Boolean) : [],
    before: f.before === 'advance' ? 'advance' : 'transfer',
  })).filter((f) => !seen.has(normalize(f.name)) && seen.add(normalize(f.name)));
}

/** Tentativas antes de liberar mesmo sem o dado. 0 = nunca libera. */
function maxAttempts(agent) {
  const n = parseInt(parseJson(agent.required_rules, {})?.max_attempts, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MAX_ATTEMPTS;
}

const dataOf = (session) => parseJson(session?.context_variables, {}) || {};
const valueOf = (data, field) => data[field.name];

function validDocument(digits) {
  const calc = (base, weights) => {
    const rest = weights.reduce((sum, w, i) => sum + Number(base[i]) * w, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  if (/^(\d)\1+$/.test(digits)) return false;
  if (digits.length === 11) {
    const a = calc(digits, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
    return `${a}${calc(digits, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])}` === digits.slice(9);
  }
  if (digits.length === 14) {
    const w = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    return `${calc(digits, w)}${calc(digits, [6, ...w])}` === digits.slice(12);
  }
  return false;
}

/** @returns {{ value?: string, error?: string }} */
export function validateField(field, raw) {
  const text = String(raw ?? '').trim();
  const digits = text.replace(/\D/g, '');
  if (!text || /^(nao (informado|informou|sei|disse)|desconhecido|n\/?a|null|undefined|-+|\?+)$/.test(normalize(text))) {
    return { error: 'não foi informado' };
  }
  switch (field.type) {
    case 'phone':
      return digits.length >= 10 && digits.length <= 13 ? { value: digits } : { error: 'telefone precisa ter DDD e número' };
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text) ? { value: text.toLowerCase() } : { error: 'e-mail inválido' };
    case 'document':
      return validDocument(digits) ? { value: digits } : { error: 'CPF ou CNPJ inválido' };
    case 'number':
      return digits ? { value: text } : { error: 'precisa ser um número' };
    case 'options': {
      if (field.options.length === 0) return { value: text };
      const found = field.options.find((o) => normalize(o) === normalize(text));
      return found ? { value: found } : { error: `precisa ser uma destas opções: ${field.options.join(', ')}` };
    }
    default:
      return { value: text.slice(0, 500) };
  }
}

export function getMissingFields(agent, session, onlyBeforeAdvance = false) {
  const data = dataOf(session);
  return parseRequiredFields(agent.required_variables)
    .filter((f) => (!onlyBeforeAdvance || f.before === 'advance') && !valueOf(data, f));
}

async function persist(session, data) {
  session.context_variables = data;
  if (session.id) {
    await query('UPDATE ai_agent_sessions SET context_variables = $2::jsonb WHERE id = $1', [session.id, JSON.stringify(data)]);
  }
}

export function buildRequiredFieldsPrompt(agent, session) {
  const fields = parseRequiredFields(agent.required_variables);
  if (fields.length === 0) return '';
  const data = dataOf(session);
  const hint = { phone: 'telefone com DDD', email: 'e-mail', document: 'CPF ou CNPJ', number: 'número', date: 'data' };
  const lines = fields.map((f) => {
    const value = valueOf(data, f);
    if (value) return `- ${f.name}: JÁ INFORMADO (${value}). Não pergunte de novo.`;
    const format = f.type === 'options' && f.options.length ? ` | opções: ${f.options.join(', ')}` : hint[f.type] ? ` | formato: ${hint[f.type]}` : '';
    return `- ${f.name}: FALTA. Pergunte: "${f.question}"${format}${f.before === 'advance' ? ' | peça logo no começo, antes de avançar' : ''}`;
  });
  return `\n\n[DADOS OBRIGATÓRIOS]\n${lines.join('\n')}\n`
    + `- Pergunte um por vez, no meio da conversa, sem parecer formulário. Se o cliente já disse o dado antes, não pergunte: salve.\n`
    + `- Assim que o cliente informar, salve com a ferramenta ${SAVE_DATA_TOOL}. Salve só o que ele disse; nunca invente nem complete.\n`
    + `- O sistema não deixa transferir enquanto faltar dado. Se o cliente pedir um atendente, explique em uma frase que precisa só do que falta.\n`
    + `- Se ele se recusar a informar, chame a transferência mesmo assim: o sistema decide se libera.\n[FIM DOS DADOS OBRIGATÓRIOS]`;
}

export function buildSaveDataTool(agent) {
  const fields = parseRequiredFields(agent.required_variables);
  if (fields.length === 0) return null;
  return {
    type: 'function',
    function: {
      name: SAVE_DATA_TOOL,
      description: 'Salva um dado que o cliente acabou de informar. Use uma vez para cada dado.',
      parameters: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: fields.map((f) => f.name), description: 'Qual dado' },
          value: { type: 'string', description: 'O que o cliente informou' },
        },
        required: ['field', 'value'],
      },
    },
  };
}

export async function saveCustomerData(agent, session, args = {}) {
  if (!session) return 'Sem conversa ativa.';
  const field = parseRequiredFields(agent.required_variables).find((f) => normalize(f.name) === normalize(args.field));
  if (!field) return `Dado "${args.field}" não existe.`;
  const { value, error } = validateField(field, args.value);
  if (error) return `NÃO SALVO: ${field.name} ${error}. Peça de novo ao cliente, com educação.`;
  await persist(session, { ...dataOf(session), [field.name]: value });
  const missing = getMissingFields(agent, session);
  return missing.length
    ? `Salvo. Ainda falta: ${missing.map((f) => f.name).join(', ')}.`
    : 'Salvo. Todos os dados obrigatórios foram informados.';
}

/** Conta uma tentativa por mensagem do cliente e diz se já pode liberar sem o dado. */
async function attemptReleases(agent, session) {
  const limit = maxAttempts(agent);
  const data = dataOf(session);
  let attempts = Number(data[ATTEMPTS_KEY]) || 0;
  if (!session._attemptCounted) {
    session._attemptCounted = true;
    attempts += 1;
    await persist(session, { ...data, [ATTEMPTS_KEY]: attempts });
  }
  return limit > 0 && attempts >= limit;
}

/** Zera as tentativas quando outro agente assume: ele começa a própria contagem. */
export async function resetAttempts(session) {
  const { [ATTEMPTS_KEY]: attempts, ...data } = dataOf(session);
  session._attemptCounted = false;
  if (attempts !== undefined) await persist(session, data);
}

/** A transferência pode sair agora? (usado também quando o cliente digita "atendente") */
export async function canTransfer(agent, session) {
  if (getMissingFields(agent, session).length === 0) return true;
  return attemptReleases(agent, session);
}

const isAdvance = (tool, args) => tool === 'create_deal' || tool === 'appbarber_appointment' || tool === 'psico_agendar'
  || (tool === 'schedule_meeting' && (args?.action || 'create') === 'create')
  || (tool === 'google_calendar_event' && args?.action === 'create');

/** Texto de bloqueio para a IA, ou null se a ferramenta pode seguir. */
export async function blockIfMissing(agent, session, tool, args) {
  if (!session) return null;
  const transferring = TRANSFER_TOOLS.includes(tool);
  if (!transferring && !isAdvance(tool, args)) return null;
  const missing = getMissingFields(agent, session, !transferring);
  if (missing.length === 0 || await attemptReleases(agent, session)) return null;
  logInfo('ai_agent_processor.blocked_missing_data', { agentId: agent.id, sessionId: session.id, toolName: tool, missing: missing.map((f) => f.name) });
  return `BLOQUEADO: antes disso falta ${missing.map((f) => f.name).join(', ')}. Não diga que transferiu nem que concluiu. `
    + `Pergunte agora ao cliente: "${missing[0].question}"`;
}

/** Resumo dos dados para o atendente humano ('' se o agente não coleta nada). */
export function describeCollectedData(agent, session) {
  const data = dataOf(session);
  const lines = Object.entries(data).filter(([k, v]) => !k.startsWith('_') && v).map(([k, v]) => `• ${k}: ${v}`);
  const missing = getMissingFields(agent, session).map((f) => f.name);
  if (missing.length) lines.push(`• Não informado: ${missing.join(', ')}`);
  return lines.join('\n');
}

/** Dados coletados, sem os controles internos. */
export function publicData(session) {
  return Object.fromEntries(Object.entries(dataOf(session)).filter(([k]) => !k.startsWith('_')));
}
