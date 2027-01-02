/** Modelos da OpenAI oferecidos nas telas. A mesma lista fica em backend/src/lib/openai.js. */
export const OPENAI_DEFAULT = "gpt-6-luna";

export const OPENAI_MODELS = [
  { id: "gpt-6-luna", name: "GPT-6 Luna (Recomendado)", description: "Rápido e o mais econômico" },
  { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", description: "Textos mais naturais, custo médio" },
  { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", description: "Mais inteligente, mais lento e mais caro" },
];

export const OPENROUTER_OPENAI_MODELS = OPENAI_MODELS.map((m) => ({ ...m, id: `openai/${m.id}`, name: `OpenAI ${m.name}` }));

/** Modelos do Gemini. A mesma lista fica em backend/src/lib/gemini.js. */
export const GEMINI_DEFAULT = "gemini-3.5-flash-lite";

export const GEMINI_MODELS = [
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite (Recomendado)", description: "Rápido e o mais econômico" },
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", description: "Mais inteligente, custo maior" },
];

export const OPENROUTER_GEMINI_MODELS = GEMINI_MODELS.map((m) => ({ ...m, id: `google/${m.id}` }));
