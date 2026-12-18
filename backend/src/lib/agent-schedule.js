/**
 * Horários de funcionamento dos agentes de IA nas conexões.
 * Sempre no horário de Brasília, qualquer que seja o fuso do servidor.
 *
 * Janela: { days: [0..6] (0 = domingo), start: 'HH:MM', end: 'HH:MM' }.
 * Janela que passa da meia-noite (ex.: 22:00 às 07:00) vale a partir do dia marcado
 * e termina na madrugada do dia seguinte.
 */

const TIME_ZONE = 'America/Sao_Paulo';
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function brazilClock(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const hour = Number(get('hour')) % 24;
  return { day: WEEKDAYS[get('weekday')], minutes: hour * 60 + Number(get('minute')) };
}

function toMinutes(value, fallback) {
  const m = String(value || fallback).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return Math.min(h * 60 + min, 24 * 60);
}

function toDays(value) {
  let days = value;
  if (typeof days === 'string') {
    try { days = JSON.parse(days); } catch { days = days.replace(/[{}]/g, '').split(','); }
  }
  if (!Array.isArray(days)) return [];
  return [...new Set(days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
}

/** Limpa janelas vindas da tela; descarta as inválidas. */
export function normalizeScheduleWindows(input) {
  let list = input;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const w of list) {
    const days = toDays(w?.days);
    const start = toMinutes(w?.start, '');
    const end = toMinutes(w?.end, '');
    if (days.length === 0 || start === null || end === null || start === end) continue;
    const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    out.push({ days, start: fmt(start), end: fmt(end) });
  }
  return out;
}

export function isWithinWindows(windows, now = new Date()) {
  const list = normalizeScheduleWindows(windows);
  if (list.length === 0) return false;
  const { day, minutes } = brazilClock(now);
  const previousDay = (day + 6) % 7;
  for (const w of list) {
    const start = toMinutes(w.start);
    const end = toMinutes(w.end);
    if (start < end) {
      if (w.days.includes(day) && minutes >= start && minutes < end) return true;
    } else {
      // Passa da meia-noite
      if (w.days.includes(day) && minutes >= start) return true;
      if (w.days.includes(previousDay) && minutes < end) return true;
    }
  }
  return false;
}

/**
 * Vínculo de agente próprio (ai_agent_connections) está dentro do horário?
 * 'keywords' só decide quem começa a conversa; para continuar, vale como ativo.
 */
export function isRegularLinkInSchedule(link, now = new Date()) {
  const mode = link?.mode || 'always';
  if (mode === 'scheduled') return isWithinWindows(link.schedule_windows, now);
  if (mode === 'business_hours') {
    return isWithinWindows([{
      days: toDays(link.business_days ?? [1, 2, 3, 4, 5]),
      start: String(link.business_hours_start || '08:00').slice(0, 5),
      end: String(link.business_hours_end || '18:00').slice(0, 5),
    }], now);
  }
  return true;
}

/** Ativação de agente global (global_agent_activations) está dentro do horário? */
export function isGlobalActivationInSchedule(activation, now = new Date()) {
  const mode = activation?.schedule_mode || 'manual';
  if (mode === 'always' || mode === 'manual') return true;
  if (mode === 'scheduled') return isWithinWindows(activation.schedule_windows, now);
  return false;
}
