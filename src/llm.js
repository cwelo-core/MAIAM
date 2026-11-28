// Provider adapters are deliberately small: MAIAM governs before this module is called.
// Keys come from the environment only and are never logged or returned to the browser.
const openaiModel = process.env.OPENAI_MODEL ?? 'gpt-4.1';
const anthropicModel = process.env.ANTHROPIC_MODEL;

export const LlmProvider = Object.freeze({ ANTHROPIC: 'anthropic', OPENAI: 'openai' });
export const isLlmProvider = (provider) => Object.values(LlmProvider).includes(provider);

export function defaultModelFor(provider) {
  if (provider === LlmProvider.ANTHROPIC) {
    if (!anthropicModel) throw new Error('Second-provider model is not configured.');
    return anthropicModel;
  }
  if (provider === LlmProvider.OPENAI) return openaiModel;
  throw new Error('Unsupported model provider.');
}

export const llmMode = () => {
  if (process.env.OPENAI_API_KEY) return LlmProvider.OPENAI;
  if (process.env.ANTHROPIC_API_KEY) return LlmProvider.ANTHROPIC;
  return 'simulated';
};

function simulated({ maxOutputTokens, prompt }) {
  return {
    model: 'simulator',
    provider: 'simulated',
    text: `Hi — thanks for reaching out. I've looked into your account and a teammate will follow up today. (simulated draft)`,
    usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.min(maxOutputTokens, 32) }
  };
}

async function generateOpenAi({ fetchImpl, maxOutputTokens, model, prompt }) {
  const response = await fetchImpl('https://api.openai.com/v1/responses', {
    body: JSON.stringify({ input: prompt, max_output_tokens: maxOutputTokens, model }),
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    method: 'POST',
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`OpenAI request failed (${response.status}).`);

  const text = body.output?.flatMap((item) => item.content ?? [])
    .filter((part) => part.type === 'output_text').map((part) => part.text).join('') ?? '';
  return {
    model: body.model ?? model,
    provider: LlmProvider.OPENAI,
    responseId: body.id,
    text,
    usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }
  };
}

async function generateAnthropic({ fetchImpl, maxOutputTokens, model, prompt }) {
  const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
    body: JSON.stringify({ max_tokens: maxOutputTokens, messages: [{ content: prompt, role: 'user' }], model }),
    headers: {
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY
    },
    method: 'POST',
    signal: AbortSignal.timeout(30_000)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`Anthropic request failed (${response.status}).`);

  const text = body.content?.filter((part) => part.type === 'text').map((part) => part.text).join('') ?? '';
  return {
    model: body.model ?? model,
    provider: LlmProvider.ANTHROPIC,
    responseId: body.id,
    text,
    usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }
  };
}

// All providers return the same shape, allowing MAIAM to reserve and reconcile once.
export async function generate({ fetchImpl = fetch, maxOutputTokens, model, prompt, provider = LlmProvider.OPENAI }) {
  if (!isLlmProvider(provider)) throw new Error('Unsupported model provider.');
  const selectedModel = model ?? defaultModelFor(provider);
  if (provider === LlmProvider.OPENAI && process.env.OPENAI_API_KEY) {
    return generateOpenAi({ fetchImpl, maxOutputTokens, model: selectedModel, prompt });
  }
  if (provider === LlmProvider.ANTHROPIC && process.env.ANTHROPIC_API_KEY) {
    return generateAnthropic({ fetchImpl, maxOutputTokens, model: selectedModel, prompt });
  }
  return simulated({ maxOutputTokens, prompt });
}
