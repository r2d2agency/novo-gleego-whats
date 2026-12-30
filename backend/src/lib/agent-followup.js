/**
 * Tentativas de retomar o contato quando o cliente para de responder à IA.
 * Config no agente (followup_config):
 *   { enabled, start: '08:00', end: '20:00', since, steps: [{ every, unit, mode, text }] }
 * mode 'ai': a IA escreve seguindo a abordagem em text. mode 'fixed': text vai como está.
 * since: só vale para mensagens da IA depois da última mudança, para não acordar conversas antigas.
 */
import { isWithinWindows } from './agent-schedule.js';

export const MAX_STEPS = 5;
/** Marca a sessão como encerrada para novas tentativas até o cliente voltar a escrever */
export const STEP_DONE = 99;
/** Tentativa que ficou parada mais que isso (servidor fora do ar, conexão caída) não é mais enviada */
export const STALE_MINUTES = 72 * 60;

const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 };
const MAX_DELAY = 7 * 1440;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const SKIP_WORD = 'NAO_ENVIAR';

const parse = (v) => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return null; }
};
const hour = (v, fallback) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : fallback);

export const stepMinutes = (step) => Math.min(MAX_DELAY, step.every * UNIT_MINUTES[step.unit]);

export function normalizeFollowup(input) {
  const c = parse(input) || {};
  const steps = (Array.isArray(c.steps) ? c.steps : []).slice(0, MAX_STEPS).map((s) => ({
    every: Math.max(1, parseInt(s?.every, 10) || 1),
    unit: UNIT_MINUTES[s?.unit] ? s.unit : 'minutes',
    mode: s?.mode === 'fixed' ? 'fixed' : 'ai',
    text: String(s?.text || '').trim().slice(0, 1000),
  })).filter((s) => s.mode === 'ai' || s.text);
  return {
    enabled: c.enabled === true && steps.length > 0,
    start: hour(c.start, '08:00'),
    end: hour(c.end, '20:00'),
    since: c.since || null,
    steps,
  };
}

/** Ao salvar: mudou alguma coisa, começa a valer daqui para a frente. */
export function followupToSave(input, current) {
  const next = normalizeFollowup(input);
  const before = normalizeFollowup(current);
  const same = JSON.stringify({ ...next, since: null }) === JSON.stringify({ ...before, since: null });
  return { ...next, since: same && before.since ? before.since : new Date().toISOString() };
}

/** Início igual ao fim vale o dia todo */
export const isFollowupHour = (config, now = new Date()) => config.start === config.end
  || isWithinWindows([{ days: ALL_DAYS, start: config.start, end: config.end }], now);

export function followupInstruction(step, number, total) {
  return `

=== INSTRUÇÃO PRIORITÁRIA ===
O cliente parou de responder. Esta é a tentativa ${number} de ${total} de retomar a conversa.
Responda só ${SKIP_WORD}, sem mais nada, se a conversa já terminou (o cliente se despediu, agradeceu e encerrou, ou já teve tudo resolvido) ou se ele disse que não tem interesse ou pediu para não receber mensagens.
${step.mode === 'fixed'
    ? 'Se a conversa ficou parada esperando o cliente, responda só ENVIAR.'
    : `Senão, escreva a mensagem que será enviada a ele agora:
- Curta, simpática e natural, com no máximo 3 frases.
- Retome o assunto em que a conversa parou. Não se apresente de novo nem cobre a demora.
- Não repita uma mensagem que já está no histórico.
- Não invente preço, prazo, desconto nem informação.
${step.text ? `Como abordar nesta tentativa: ${step.text}` : ''}`}
===`;
}

export const isSkip = (text) => /N[AÃ]O[_ ]ENVIAR/i.test(String(text || ''));
