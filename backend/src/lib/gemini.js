/**
 * Tudo que depende da versão dos modelos do Gemini fica aqui, como openai.js faz com a OpenAI.
 * Ao trocar de geração, ajuste também src/lib/ai-models.ts.
 * Desligamentos: https://ai.google.dev/gemini-api/docs/deprecations
 */
export const GEMINI_DEFAULT = 'gemini-3.5-flash-lite';

export const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite (Recomendado)', description: 'Rápido e o mais econômico' },
  { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', description: 'Mais inteligente, custo maior' },
];
export const OPENROUTER_GEMINI_MODELS = GEMINI_MODELS.map((m) => ({ ...m, id: `google/${m.id}` }));

/** Modelos desligados ou redirecionados pelo Google. Também usados em SQL (init-db): só regex simples. */
export const RETIRED_TO_LITE = '^(google/)?gemini-(1[.]5-flash|2[.]0-flash|2[.]5-flash$|2[.]5-flash-preview|3[.]1-flash-lite$)';
export const RETIRED_TO_FLASH = '^(google/)?gemini-(pro|1[.]0|1[.]5-pro|2[.]0-pro|2[.]5-pro)';

/** Troca um modelo desligado pelo substituto; os outros passam como estão */
export function currentGeminiModel(model, fallback = GEMINI_DEFAULT) {
  const id = String(model || '').trim() || fallback;
  const prefix = id.startsWith('google/') ? 'google/' : '';
  if (new RegExp(RETIRED_TO_LITE).test(id)) return `${prefix}gemini-3.5-flash-lite`;
  if (new RegExp(RETIRED_TO_FLASH).test(id)) return `${prefix}gemini-3.8-flash`;
  return id;
}

function generationConfig(model, { temperature, maxTokens, responseFormat }) {
  const config = { maxOutputTokens: maxTokens };
  if (/^gemini-[12][.]/.test(model)) {
    config.temperature = temperature;
  } else {
    // Do 3 em diante ele raciocina antes de responder, gastando do mesmo limite: sem folga, a
    // resposta volta vazia. A temperatura foi aposentada.
    const lite = model.includes('flash-lite');
    config.thinkingConfig = { thinkingLevel: lite ? 'MINIMAL' : 'LOW' };
    config.maxOutputTokens += lite ? 1000 : 4000;
  }
  if (responseFormat?.type === 'json_object') config.responseMimeType = 'application/json';
  return config;
}

/** Faz a chamada e devolve a resposta HTTP, sem tratar erro. body: contents, tools, systemInstruction */
export function requestGemini({ apiKey, model }, body, { temperature = 0.7, maxTokens = 1000, responseFormat } = {}) {
  const current = currentGeminiModel(model);
  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${current}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ ...body, generationConfig: generationConfig(current, { temperature, maxTokens, responseFormat }) }),
  });
}

/** Partes da resposta, sem o raciocínio */
export const geminiParts = (data) => (data.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought);

export const geminiText = (data) => geminiParts(data).map((p) => p.text || '').join('');
