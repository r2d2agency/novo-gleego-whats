/**
 * Busca nos campos adicionais (custom_fields) das telas do CRM.
 * Olha só os valores, não o nome do campo. "param" é o marcador do texto já com %.
 */
export function customFieldsMatch(col, param) {
  return `(${col}::text ILIKE ${param} AND EXISTS (
    SELECT 1 FROM jsonb_each_text(CASE WHEN jsonb_typeof(${col}) = 'object' THEN ${col} ELSE '{}'::jsonb END) cf WHERE cf.value ILIKE ${param}))`;
}

/** Todos os valores dos campos adicionais em um texto só */
export function customFieldsText(col) {
  return `(SELECT string_agg(cf.value, ' ') FROM jsonb_each_text(CASE WHEN jsonb_typeof(${col}) = 'object' THEN ${col} ELSE '{}'::jsonb END) cf)`;
}

/** Código interno: texto livre, até 60 letras ou números */
export const cleanInternalCode = (v) => String(v ?? '').trim().slice(0, 60) || null;
