/**
 * Caminhos do fluxo externo. Mesmas regras da tela (src/lib/form-logic.ts): mude as duas juntas.
 *
 * field.logic = {
 *   match: 'all' | 'any',
 *   rules: [{ field_key, op: 'eq' | 'neq' | 'contains' | 'filled' | 'empty', value }],  // quando mostrar
 *   finish_on: ['Não'],                                                                 // respostas que encerram
 * }
 */
const OPS = ['eq', 'neq', 'contains', 'filled', 'empty'];
const norm = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

export const YES_NO = ['Sim', 'Não'];
const parse = (value) => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return null; }
};

function cleanRule(rule) {
  if (!rule?.field_key || !OPS.includes(rule.op)) return null;
  return { field_key: String(rule.field_key), op: rule.op, value: String(rule.value ?? '').slice(0, 500) };
}

export function cleanLogic(value) {
  const logic = parse(value) || {};
  return {
    match: logic.match === 'any' ? 'any' : 'all',
    rules: (Array.isArray(logic.rules) ? logic.rules : []).map(cleanRule).filter(Boolean),
    finish_on: (Array.isArray(logic.finish_on) ? logic.finish_on : []).map(String).filter(Boolean),
  };
}

/** Finais por resposta: { field_key, op, value, message, redirect_url } */
export function cleanEndings(value) {
  const list = parse(value);
  return (Array.isArray(list) ? list : []).map((e) => {
    const rule = cleanRule(e);
    return rule && { ...rule, message: String(e.message || '').trim(), redirect_url: String(e.redirect_url || '').trim() };
  }).filter(Boolean);
}

function matches(rule, answer) {
  const a = norm(answer);
  const v = norm(rule.value);
  switch (rule.op) {
    case 'eq': return a !== '' && a === v;
    case 'neq': return a !== '' && a !== v;
    case 'contains': return v !== '' && a.includes(v);
    case 'filled': return a !== '';
    default: return a === '';
  }
}

/** Perguntas do caminho de quem respondeu, na ordem. */
export function visibleFields(fields, data = {}) {
  const known = new Set();
  const answers = {};
  const path = [];
  for (const field of fields) {
    const logic = cleanLogic(field.logic);
    // Só vale condição de pergunta anterior; a de pergunta apagada é ignorada
    const rules = logic.rules.filter((r) => known.has(r.field_key));
    known.add(field.field_key);
    const show = rules.length === 0
      || (logic.match === 'any' ? rules.some((r) => matches(r, answers[r.field_key])) : rules.every((r) => matches(r, answers[r.field_key])));
    if (!show) continue;
    path.push(field);
    answers[field.field_key] = data?.[field.field_key];
    const choice = ['select', 'yes_no'].includes(field.field_type);
    if (choice && logic.finish_on.some((v) => matches({ op: 'eq', value: v }, answers[field.field_key]))) break;
  }
  return path;
}

/** Tira do envio as respostas que ficaram fora do caminho (a pessoa voltou e mudou de ideia). */
export function keepPathAnswers(fields, data = {}) {
  const path = new Set(visibleFields(fields, data).map((f) => f.field_key));
  const all = new Set(fields.map((f) => f.field_key));
  return Object.fromEntries(Object.entries(data || {}).filter(([key]) => !all.has(key) || path.has(key)));
}

/** Perguntas que nem todo mundo vê: não podem ser obrigatórias no card do CRM. */
export function optionalKeys(fields) {
  const keys = new Set();
  let canFinish = false;
  for (const field of fields) {
    const logic = cleanLogic(field.logic);
    if (canFinish || logic.rules.length > 0) keys.add(field.field_key);
    if (logic.finish_on.length > 0) canFinish = true;
  }
  return keys;
}

export const findEnding = (endings, data = {}) => cleanEndings(endings).find((e) => matches(e, data?.[e.field_key])) || null;
