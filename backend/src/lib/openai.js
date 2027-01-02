/**
 * Tudo que depende da versão dos modelos da OpenAI fica aqui: lista, substitutos dos desligados,
 * formato das chamadas e transcrição. Ao trocar de geração, ajuste também src/lib/ai-models.ts.
 * Desligamentos: https://developers.openai.com/api/docs/deprecations
 */
import { logInfo } from '../logger.js';

export const OPENAI_DEFAULT = 'gpt-6-luna';

export const OPENAI_MODELS = [
  { id: 'gpt-6-luna', name: 'GPT-6 Luna (Recomendado)', description: 'Rápido e o mais econômico' },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', description: 'Textos mais naturais, custo médio' },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', description: 'Mais inteligente, mais lento e mais caro' },
];
export const OPENROUTER_OPENAI_MODELS = OPENAI_MODELS.map((m) => ({ ...m, id: `openai/${m.id}`, name: `OpenAI ${m.name}` }));

/** Modelos desligados ou com data marcada. Também usados em SQL (init-db): só regex simples. */
export const RETIRED_TO_LUNA = '^(openai/)?(gpt-4o|gpt-4[.]1|gpt-3[.]5|chatgpt-4o|gpt-5-mini|gpt-5-nano|gpt-5[.]4-nano|o1-mini|o3-mini|o4-mini)';
export const RETIRED_TO_SOL = '^(openai/)?(gpt-4$|gpt-4-|gpt-5$|gpt-5-|gpt-5[.]1|o1|o3)';

/** Troca um modelo desligado pelo substituto; os outros passam como estão */
export function currentOpenAIModel(model, fallback = OPENAI_DEFAULT) {
  const id = String(model || '').trim() || fallback;
  const prefix = id.startsWith('openai/') ? 'openai/' : '';
  if (new RegExp(RETIRED_TO_LUNA).test(id)) return `${prefix}gpt-6-luna`;
  if (new RegExp(RETIRED_TO_SOL).test(id)) return `${prefix}gpt-6.2-sol`;
  return id;
}

/** GPT-6 raciocina antes de responder. Desligado onde dá: conversa rápida e com temperatura. Sol não aceita 'none'. */
const reasoningEffort = (model) => {
  if (/gpt-6[^/]*-(sol|astra)/.test(model)) return 'low';
  return /gpt-(6|5[.][4-9])/.test(model) ? 'none' : null;
};
/** O raciocínio gasta do mesmo limite da resposta: sem folga, ela volta vazia */
const REASONING_ROOM = 4000;

const number = (value, fallback) => {
  const n = typeof value === 'number' ? value : parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

/** Parâmetros que mudam conforme o modelo, no formato do Chat Completions */
export function chatParams(model, { temperature, maxTokens }) {
  const effort = reasoningEffort(model);
  const limit = Math.max(16, Math.round(number(maxTokens, 1000)));
  const params = { max_completion_tokens: effort === 'low' ? limit + REASONING_ROOM : limit };
  if (effort) params.reasoning_effort = effort;
  if (effort !== 'low') params.temperature = number(temperature, 0.7);
  return params;
}

/** Terra, Sol e Astra só aceitam ferramentas pela Responses API */
const usesResponses = (model) => /^gpt-6.*-(terra|sol|astra)/.test(model);

const toInput = (messages) => messages.flatMap((msg) => {
  if (msg.role === 'tool') return [{ type: 'function_call_output', call_id: msg.tool_call_id, output: String(msg.content ?? '') }];
  const calls = (msg.tool_calls || []).map((c) => ({
    type: 'function_call', call_id: c.id, name: c.function.name, arguments: c.function.arguments,
  }));
  if (!msg.content && calls.length > 0) return calls;
  const content = Array.isArray(msg.content)
    ? msg.content.map((p) => (p.type === 'image_url'
      ? { type: 'input_image', image_url: p.image_url?.url, detail: p.image_url?.detail || 'auto' }
      : { type: msg.role === 'assistant' ? 'output_text' : 'input_text', text: p.text || '' }))
    : String(msg.content ?? '');
  return [{ role: msg.role, content }, ...calls];
});

function responsesBody(model, messages, options) {
  const { max_completion_tokens, reasoning_effort, temperature } = chatParams(model, options);
  const choice = options.toolChoice;
  return {
    model,
    input: toInput(messages),
    store: false,
    max_output_tokens: max_completion_tokens,
    reasoning: { effort: reasoning_effort },
    ...(temperature === undefined ? {} : { temperature }),
    ...(options.tools ? {
      // strict: false — o padrão daqui exige todos os campos, e as ferramentas têm campos opcionais
      tools: options.tools.map((t) => ({
        type: 'function', name: t.function.name, description: t.function.description, parameters: t.function.parameters, strict: false,
      })),
      tool_choice: choice?.function ? { type: 'function', name: choice.function.name } : choice || 'auto',
    } : {}),
    ...(options.responseFormat ? { text: { format: options.responseFormat } } : {}),
  };
}

const chatBody = (model, messages, options) => ({
  model,
  messages,
  ...chatParams(model, options),
  ...(options.tools ? { tools: options.tools, tool_choice: options.toolChoice || 'auto' } : {}),
  ...(options.responseFormat ? { response_format: options.responseFormat } : {}),
});

/** Faz a chamada e devolve a resposta HTTP, sem tratar erro */
export async function requestOpenAI({ apiKey, model }, messages, options = {}) {
  const send = (id) => {
    const responses = usesResponses(id);
    return fetch(`https://api.openai.com/v1/${responses ? 'responses' : 'chat/completions'}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify((responses ? responsesBody : chatBody)(id, messages, options)),
    });
  };
  const current = currentOpenAIModel(model);
  const response = await send(current);
  // Chave limitada a alguns modelos: enquanto o antigo existir, continua respondendo por ele
  if ([403, 404].includes(response.status) && model && model !== current) {
    logInfo('openai.model_not_allowed', { model, current, status: response.status });
    const old = await send(model);
    if (old.ok) return old;
  }
  return response;
}

const parseArguments = (value) => JSON.parse(value || '{}');

/** Lê a resposta das duas APIs no formato usado pelo sistema */
export function readOpenAI(data) {
  if (Array.isArray(data.output)) {
    const text = data.output.filter((o) => o.type === 'message')
      .flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
    return {
      content: text,
      toolCalls: data.output.filter((o) => o.type === 'function_call')
        .map((o) => ({ id: o.call_id, name: o.name, arguments: parseArguments(o.arguments) })),
      tokensUsed: data.usage?.total_tokens || 0,
      model: data.model,
    };
  }
  const message = data.choices?.[0]?.message;
  return {
    content: message?.content || '',
    toolCalls: (message?.tool_calls || []).map((tc) => ({
      id: tc.id, name: tc.function.name, arguments: parseArguments(tc.function.arguments),
    })),
    tokensUsed: data.usage?.total_tokens || 0,
    model: data.model,
  };
}

/**
 * Transcreve um áudio em português. segments: pede as marcas de tempo, que só o whisper-1 tem;
 * ele é desligado em 26/02/2027, e a partir daí volta só o texto.
 */
export async function transcribeOpenAI({ file, apiKey, segments = false, prompt }) {
  const models = segments ? ['whisper-1', 'gpt-transcribe'] : ['gpt-transcribe', 'whisper-1'];
  let failure;
  for (const model of models) {
    const form = new FormData();
    form.append('file', file);
    form.append('model', model);
    form.append(model === 'whisper-1' ? 'language' : 'languages[]', 'pt');
    if (prompt) form.append('prompt', prompt);
    if (segments && model === 'whisper-1') {
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'segment');
    }
    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form,
    });
    if (response.ok) return response.json();
    const error = new Error(`Transcrição OpenAI ${response.status}: ${(await response.text().catch(() => '')).slice(0, 300)}`);
    failure = failure || error;
    // Chave inválida, sem saldo ou serviço fora: o outro modelo também falharia
    if (![400, 403, 404].includes(response.status)) break;
  }
  throw failure;
}
