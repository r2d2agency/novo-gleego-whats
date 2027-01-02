import type { FieldLogic, FieldRule, FormEnding, FormField } from "@/hooks/use-external-forms";

// Caminhos do fluxo externo. Mesmas regras do servidor (backend/src/lib/form-logic.js): mude as duas juntas.

export const YES_NO = ["Sim", "Não"];

export const OPS: Array<{ value: FieldRule["op"]; label: string }> = [
  { value: "eq", label: "é" },
  { value: "neq", label: "não é" },
  { value: "contains", label: "contém" },
  { value: "filled", label: "foi respondida" },
  { value: "empty", label: "ficou em branco" },
];
export const needsValue = (op: FieldRule["op"]) => op !== "filled" && op !== "empty";

const norm = (v: unknown) =>
  String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();

export function fieldOptions(field?: FormField | null): string[] {
  if (!field) return [];
  if (field.field_type === "yes_no") return YES_NO;
  let options: unknown = field.options;
  if (typeof options === "string") {
    try { options = JSON.parse(options); } catch { options = String(options).split("\n"); }
  }
  return Array.isArray(options) ? options.map((o) => String(o).trim()).filter(Boolean) : [];
}

export const isChoice = (field?: FormField | null) =>
  !!field && (field.field_type === "yes_no" || (field.field_type === "select" && fieldOptions(field).length > 0));

export const logicOf = (field: FormField): FieldLogic => ({
  match: field.logic?.match === "any" ? "any" : "all",
  rules: field.logic?.rules || [],
  finish_on: field.logic?.finish_on || [],
});

function matches(rule: Pick<FieldRule, "op" | "value">, answer: unknown) {
  const a = norm(answer);
  const v = norm(rule.value);
  switch (rule.op) {
    case "eq": return a !== "" && a === v;
    case "neq": return a !== "" && a !== v;
    case "contains": return v !== "" && a.includes(v);
    case "filled": return a !== "";
    default: return a === "";
  }
}

/** Perguntas do caminho de quem está respondendo, na ordem. */
export function visibleFields(fields: FormField[], values: Record<string, string>): FormField[] {
  const known = new Set<string>();
  const answers: Record<string, string> = {};
  const path: FormField[] = [];
  for (const field of fields) {
    const logic = logicOf(field);
    const rules = logic.rules.filter((r) => known.has(r.field_key));
    known.add(field.field_key);
    const ok = (r: FieldRule) => matches(r, answers[r.field_key]);
    if (rules.length > 0 && !(logic.match === "any" ? rules.some(ok) : rules.every(ok))) continue;
    path.push(field);
    answers[field.field_key] = values[field.field_key] || "";
    if (isChoice(field) && logic.finish_on.some((v) => matches({ op: "eq", value: v }, answers[field.field_key]))) break;
  }
  return path;
}

/** Respostas só do caminho percorrido */
export const pathAnswers = (fields: FormField[], values: Record<string, string>) =>
  Object.fromEntries(
    visibleFields(fields, values).filter((f) => values[f.field_key] !== undefined).map((f) => [f.field_key, values[f.field_key]]),
  );

const ruleText = (rule: FieldRule, fields: FormField[]) => {
  const label = fields.find((f) => f.field_key === rule.field_key)?.field_label || "pergunta apagada";
  const op = OPS.find((o) => o.value === rule.op)?.label;
  return `"${label}" ${op}${needsValue(rule.op) ? ` ${rule.value || "..."}` : ""}`;
};

export const describeLogic = (field: FormField, fields: FormField[]) => {
  const { rules, match } = logicOf(field);
  return rules.map((r) => ruleText(r, fields)).join(match === "any" ? " ou " : " e ");
};

/** Apaga o que não vale mais: condições de pergunta removida e "encerrar" em pergunta sem opções */
export const tidyFields = (fields: FormField[]): FormField[] => {
  const keys = new Set(fields.map((f) => f.field_key));
  return fields.map((f) => {
    const logic = logicOf(f);
    const options = fieldOptions(f);
    return {
      ...f,
      options: f.field_type === "yes_no" ? YES_NO : f.options,
      logic: {
        ...logic,
        rules: logic.rules.filter((r) => keys.has(r.field_key)),
        finish_on: isChoice(f) ? logic.finish_on.filter((v) => options.includes(v)) : [],
      },
    };
  });
};

/** Mensagem de erro, ou null se os caminhos estão certos */
export function logicError(fields: FormField[], endings: FormEnding[]): string | null {
  const check = (rule: FieldRule, where: string, before: FormField[]) => {
    const source = before.find((f) => f.field_key === rule.field_key);
    if (!source) {
      return fields.some((f) => f.field_key === rule.field_key)
        ? `${where}: a condição usa uma pergunta que vem depois. Mude a ordem.`
        : `${where}: escolha a pergunta da condição`;
    }
    if (!needsValue(rule.op)) return null;
    if (!rule.value.trim()) return `${where}: escolha a resposta da condição`;
    if (rule.op !== "contains" && isChoice(source) && !fieldOptions(source).includes(rule.value)) {
      return `${where}: a resposta "${rule.value}" não existe mais em "${source.field_label}"`;
    }
    return null;
  };
  for (let i = 0; i < fields.length; i++) {
    for (const rule of logicOf(fields[i]).rules) {
      const error = check(rule, `Pergunta ${i + 1}`, fields.slice(0, i));
      if (error) return error;
    }
  }
  for (let i = 0; i < endings.length; i++) {
    const error = check(endings[i], `Final ${i + 1}`, fields);
    if (error) return error;
    if (!endings[i].message.trim() && !endings[i].redirect_url?.trim()) return `Final ${i + 1}: escreva a mensagem ou o link`;
  }
  return null;
}
