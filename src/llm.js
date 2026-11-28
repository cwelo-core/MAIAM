// OpenAI Responses API when OPENAI_API_KEY is set; otherwise a clearly labelled simulator.
// The key is read from the environment only and never logged or returned.
const model = process.env.OPENAI_MODEL ?? 'gpt-4.1';

export const llmMode = () => (process.env.OPENAI_API_KEY ? 'openai' : 'simulated');

export async function generate({ prompt, maxOutputTokens }) {
  if (!process.env.OPENAI_API_KEY) {
    const text = `Hi — thanks for reaching out. I've looked into your account and a teammate will follow up today. (simulated draft)`;
    return {
      model: 'simulator',
      provider: 'simulated',
      text,
      usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.min(maxOutputTokens, 32) }
    };
  }

  const response = await fetch('https://api.openai.com/v1/responses', {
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
    model: body.model,
    provider: 'openai',
    responseId: body.id,
    text,
    usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 }
  };
}
