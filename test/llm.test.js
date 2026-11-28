import assert from 'node:assert/strict';
import test from 'node:test';

import { generate } from '../src/llm.js';

test('Claude Messages adapter normalizes Anthropic responses without a network call', async () => {
  const savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test-key-not-a-secret';
  let request;
  try {
    const result = await generate({
      fetchImpl: async (url, options) => {
        request = { body: JSON.parse(options.body), headers: options.headers, url };
        return new Response(JSON.stringify({
          content: [{ text: 'Claude result', type: 'text' }],
          id: 'msg_test',
          model: 'claude-test-model',
          usage: { input_tokens: 11, output_tokens: 13 }
        }), { status: 200 });
      },
      maxOutputTokens: 20,
      model: 'claude-test-model',
      prompt: 'Hello Claude',
      provider: 'anthropic'
    });
    assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(request.headers['anthropic-version'], '2023-06-01');
    assert.deepEqual(request.body, { max_tokens: 20, messages: [{ content: 'Hello Claude', role: 'user' }], model: 'claude-test-model' });
    assert.deepEqual(result, {
      model: 'claude-test-model', provider: 'anthropic', responseId: 'msg_test', text: 'Claude result', usage: { inputTokens: 11, outputTokens: 13 }
    });
  } finally {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
  }
});
