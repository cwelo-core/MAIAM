// Model calls use fetch directly. Credentials are read only from the process
// environment and are never returned, stored, or written to the audit ledger.
const PROVIDERS = new Set(['anthropic', 'openai']);

function defaultModelFor(provider) {
  if (provider === 'openai') return process.env.OPENAI_MODEL ?? 'gpt-4.1';
  // An Anthropic model must be named explicitly before a real call can leave MAIAM.
  return process.env.ANTHROPIC_MODEL ?? 'anthropic-model-unconfigured';
}

function apiKeyFor(provider) {
  return provider === 'openai' ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
}

function outputText(content = []) {
  return content.filter((part) => part.type === 'text' || part.type === 'output_text')
    .map((part) => part.text ?? '').join('');
}

export function normalizeModelConfiguration(configuration = {}) {
  const provider = configuration.provider ?? process.env.MAIAM_DEFAULT_MODEL_PROVIDER ?? 'openai';
  if (!PROVIDERS.has(provider)) throw new Error('Unsupported model provider.');

  const requestedModel = configuration.model;
  const model = typeof requestedModel === 'string' && requestedModel.trim() && !['simulated', 'unconfigured'].includes(requestedModel)
    ? requestedModel.trim()
    : defaultModelFor(provider);
  return Object.freeze({ model, provider });
}

export const defaultModelConfiguration = () => normalizeModelConfiguration();

// This is a display-only summary of the default configuration. Individual
// agents always use their registered provider and model at execution time.
export const llmMode = () => {
  const { provider } = defaultModelConfiguration();
  return apiKeyFor(provider) ? provider : 'simulated';
};

function simulatedOutput({ maxOutputTokens, prompt, provider }) {
  return {
    model: `simulator-${provider}`,
    provider: 'simulated',
    text: `Hi — thanks for reaching out. I've looked into your account and a teammate will follow up today. (simulated ${provider} draft)`,
    usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.min(maxOutputTokens, 32) }
  };
}

async function openAiGenerate({ apiKey, fetchImpl, maxOutputTokens, model, prompt }) {
  const response = await fetchImpl('https://api.openai.com/v1/responses', {
    body: JSON.stringify({ input: prompt, max_output_tokens: maxOutputTokens, model }),
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    method: 'POST',
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`OpenAI request failed (${response.status}).`);

  return {
    model: body.model ?? model,
    provider: 'openai',
    responseId: body.id,
    text: outputText(body.output?.flatMap((item) => item.content ?? [])),
    usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }
  };
}

async function anthropicGenerate({ apiKey, fetchImpl, maxOutputTokens, model, prompt }) {
  if (model === 'anthropic-model-unconfigured') {
    throw new Error('ANTHROPIC_MODEL must be configured before an Anthropic call can run.');
  }

  const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
    body: JSON.stringify({ max_tokens: maxOutputTokens, messages: [{ content: prompt, role: 'user' }], model }),
    headers: {
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
      'x-api-key': apiKey
    },
    method: 'POST',
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`Anthropic request failed (${response.status}).`);

  return {
    model: body.model ?? model,
    provider: 'anthropic',
    responseId: body.id,
    text: outputText(body.content),
    usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }
  };
}

// `provider` and `model` must come from the registered agent configuration in
// server.js. The HTTP action schema does not expose either field.
export async function generate({ prompt, maxOutputTokens, provider, model, fetchImpl = globalThis.fetch }) {
  const configuration = normalizeModelConfiguration({ model, provider });
  const apiKey = apiKeyFor(configuration.provider);
  if (!apiKey) return simulatedOutput({ maxOutputTokens, prompt, provider: configuration.provider });
  if (typeof fetchImpl !== 'function') throw new Error('A fetch implementation is required for model calls.');

  if (configuration.provider === 'openai') {
    return openAiGenerate({ apiKey, fetchImpl, maxOutputTokens, model: configuration.model, prompt });
  }
  return anthropicGenerate({ apiKey, fetchImpl, maxOutputTokens, model: configuration.model, prompt });
}
