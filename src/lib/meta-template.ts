/** Leitura dos templates da Meta: textos, campos a preencher e prévia. */

export interface TemplateComponent {
  type?: string;
  format?: string;
  text?: string;
  buttons?: Array<{ type?: string; text?: string; url?: string }>;
}

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  category?: string;
  status?: string;
  connection_name?: string;
  connection_id?: string;
  components: TemplateComponent[] | null;
}

/** Template escolhido e preenchido, no formato que o servidor recebe. */
export interface TemplateSelection {
  connection_id: string;
  template_name: string;
  language: string;
  components: TemplateComponent[];
  param_values: Record<string, string>;
  preview: string;
}

const PLACEHOLDER = /\{\{\s*\w+\s*\}\}/g;
export const HEADER_MEDIA_KEY = "{{header_media}}";

export const findComponent = (components: TemplateComponent[] | null | undefined, type: string) =>
  (components || []).find((c) => (c.type || "").toUpperCase() === type);

/** Campos a preencher: variáveis do cabeçalho/corpo ({{1}} ou {{nome}}) e botões com link variável. */
export function getTemplateParams(components: TemplateComponent[]) {
  const text = `${findComponent(components, "HEADER")?.text || ""} ${findComponent(components, "BODY")?.text || ""}`;
  const params = [...new Set(text.match(PLACEHOLDER) || [])].map((key) => ({ key, label: key }));
  (findComponent(components, "BUTTONS")?.buttons || []).forEach((b, i) => {
    if (b.type === "URL" && b.url?.includes("{{")) {
      params.push({ key: `{{button_${i}}}`, label: `Link do botão "${b.text || i + 1}"` });
    }
  });
  return params;
}

export function getMediaFormat(components: TemplateComponent[]) {
  const format = (findComponent(components, "HEADER")?.format || "").toUpperCase();
  return format === "IMAGE" || format === "VIDEO" || format === "DOCUMENT" ? format : null;
}

export function isTemplateIncomplete(components: TemplateComponent[], params: Record<string, string> = {}) {
  const keys = getTemplateParams(components).map((p) => p.key);
  if (getMediaFormat(components)) keys.push(HEADER_MEDIA_KEY);
  return keys.some((key) => !params[key]?.trim());
}

/** Troca as variáveis preenchidas; as vazias continuam visíveis. */
export const fillTemplate = (text: string | undefined, params: Record<string, string>) =>
  (text || "").replace(PLACEHOLDER, (key) => params[key] || key);
