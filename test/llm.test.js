import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';

import { generate, normalizeModelConfiguration } from '../src/llm.js';

function restoreEnvironment(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('the Anthropic adapter normalizes a Messages response without a network call', async () => {
  const previousKey = process.env.ANTHROPIC_API_KEY;
  const syntheticKey = randomBytes(24).toString('base64url');
  let request;
  process.env.ANTHROPIC_API_KEY = syntheticKey;

  try {
    const output = await generate({
      fetchImpl: async (url, options) => {
        request = { options, url };
        return new Response(JSON.stringify({
          content: [{ text: 'A governed reply.', type: 'text' }],
          id: 'msg_local_test',
          model: 'provider-model',
          usage: { input_tokens: 7, output_tokens: 9 }
        }), { headers: { 'content-type': 'application/json' }, status: 200 });
      },
      maxOutputTokens: 12,
      model: 'provider-model',
      prompt: 'Write a governed reply.',
      provider: 'anthropic'
    });

    assert.equal(request.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(request.options.method, 'POST');
    assert.equal(request.options.headers['anthropic-version'], '2023-06-01');
    assert.equal(request.options.headers['x-api-key'], syntheticKey);
    assert.deepEqual(JSON.parse(request.options.body), {
      max_tokens: 12,
      messages: [{ content: 'Write a governed reply.', role: 'user' }],
      model: 'provider-model'
    });
    assert.deepEqual(output, {
      model: 'provider-model',
      provider: 'anthropic',
      responseId: 'msg_local_test',
      text: 'A governed reply.',
      usage: { inputTokens: 7, outputTokens: 9 }
    });
  } finally {
    restoreEnvironment('ANTHROPIC_API_KEY', previousKey);
  }
});

test('unsupported model providers fail closed before a request can be dispatched', async () => {
  assert.throws(() => normalizeModelConfiguration({ provider: 'untrusted-provider' }), /Unsupported model provider/);
  await assert.rejects(
    generate({
      fetchImpl: async () => { throw new Error('fetch must not run'); },
      maxOutputTokens: 1,
      model: 'ignored',
      prompt: 'test',
      provider: 'untrusted-provider'
    }),
    /Unsupported model provider/
  );
});
