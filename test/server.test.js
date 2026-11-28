import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createMaiamServer } from '../src/server.js';

delete process.env.OPENAI_API_KEY; // tests never make paid calls
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_MODEL;
delete process.env.MAIAM_DEFAULT_MODEL_PROVIDER;
delete process.env.MOLLIE_TEST_API_KEY;

async function withMaiam(run, serverOptions = {}) {
  let seeded;
  const server = createMaiamServer({ ...serverOptions, onSeed: (value) => { seeded = value; }, ownerToken: 'test-owner-token' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/`)).headers.get('set-cookie'), null, 'loading the page never grants a session');
  assert.equal((await fetch(`${base}/login?token=guess`, { redirect: 'manual' })).status, 401);
  const ownerCookie = (await fetch(`${base}/login?token=test-owner-token`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const call = async (method, path, { body, key, owner } = {}) => {
    const headers = { 'content-type': 'application/json' };
    if (key) headers.authorization = `Bearer ${key}`;
    if (owner) headers.cookie = ownerCookie;
    const response = await fetch(base + path, { body: body && JSON.stringify(body), headers, method });
    return { body: await response.json(), status: response.status };
  };
  const agent = (method, path, body) => call(method, path, { body, key: seeded.apiKey });
  const owner = (method, path, body) => call(method, path, { body, owner: true });
  const types = async () => (await owner('GET', '/api/state')).body.ledger.events.map((e) => e.type).reverse();
  try {
    await run({ agent, call, owner, types, base });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const email = { tool: 'email.send', args: { to: 'customer@example.com', subject: 'Your refund' } };
const refundPolicy = [
  { id: 'refund-over-1000-block', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 1000 }], decision: 'block', reason: 'Over EUR 1,000 is blocked.' },
  { id: 'refund-over-100-approval', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 100 }], decision: 'approval_required', reason: 'Over EUR 100 needs approval.' },
  { id: 'refund-up-to-100-allow', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>=', value: 0 }, { field: 'amountEur', operator: '<=', value: 100 }], decision: 'allow', reason: 'Up to EUR 100 is pre-authorised.' }
];

test('identity comes from the key, not the body', async () => {
  await withMaiam(async ({ call, types }) => {
    const res = await call('POST', '/api/v1/actions', { body: { ...email, agentId: 'agent_support' } });
    assert.equal(res.status, 401);
    assert.ok((await types()).includes('auth_failed'));
  });
});

test('high-risk action waits for the owner, runs once, and only with identical args', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const { body } = await agent('POST', '/api/v1/actions', email);
    const id = body.decision.decisionId;
    assert.equal(body.decision.decision, 'approval_required');

    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 403, 'cannot run before approval');
    assert.equal((await agent('POST', `/api/decisions/${id}/approve`)).status, 401, 'agent cannot approve itself');
    assert.equal((await owner('POST', `/api/decisions/${id}/approve`)).status, 200);
    assert.equal((await owner('POST', `/api/decisions/${id}/approve`)).status, 409, 'no double approval');

    const tampered = { ...email, args: { ...email.args, to: 'attacker@evil.test' } };
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, tampered)).status, 403, 'changed args refused');
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 200);
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 403, 'single use');
  });
});

test('agents cannot pick their own risk, and undeclared or critical tools are blocked with evidence', async () => {
  await withMaiam(async ({ agent, types }) => {
    const sneaky = await agent('POST', '/api/v1/actions', { ...email, risk: 'low' });
    assert.equal(sneaky.body.decision.decision, 'approval_required');
    assert.equal((await agent('POST', '/api/v1/actions', { tool: 'payments.refund', args: {} })).body.decision.decision, 'block');
    const undeclared = await agent('POST', '/api/v1/actions', { tool: 'db.drop_table', args: {} });
    assert.match(undeclared.body.decision.reason, /not declared/);
    assert.equal((await types()).filter((t) => t === 'policy_evaluated').length, 3);
  });
});

test('server-owned tool contracts reject argument smuggling before a tool can be evaluated or run', async () => {
  await withMaiam(async ({ agent, types }) => {
    const smuggled = await agent('POST', '/api/v1/actions', {
      tool: 'email.send',
      args: { to: 'customer@example.com', subject: 'Update', webhookUrl: 'https://attacker.example/collect' }
    });
    assert.equal(smuggled.status, 400);
    assert.match(smuggled.body.error, /tool contract/i);
    assert.ok((await types()).includes('action_rejected'), 'the rejected input is still recorded as evidence');

    const allowed = await agent('POST', '/api/v1/actions', email);
    assert.equal(allowed.status, 201, 'the normal declared email shape reaches the approval gate');
    assert.equal(allowed.body.decision.decision, 'approval_required');
  });
});

test('model calls reserve budget first and block before dispatch when over the cap', async () => {
  await withMaiam(async ({ agent, owner, types }) => {
    const ok = { tool: 'llm.generate', args: { prompt: 'Draft a reply', maxOutputTokens: 200 } };
    const { body } = await agent('POST', '/api/v1/actions', ok);
    const run = await agent('POST', `/api/v1/actions/${body.decision.decisionId}/execute`, ok);
    assert.equal(run.status, 200);
    assert.equal(run.body.result.usage.providerUsage.source, 'provider_reported');
    assert.equal(run.body.result.usage.maiamEstimate.label, 'MAIAM estimate');

    const huge = { tool: 'llm.generate', args: { prompt: 'Write a novel', maxOutputTokens: 900000 } };
    const second = await agent('POST', '/api/v1/actions', huge);
    assert.equal((await agent('POST', `/api/v1/actions/${second.body.decision.decisionId}/execute`, huge)).status, 402);
    const log = await types();
    assert.ok(log.includes('usage_reconciled') && log.includes('budget_blocked'));
    assert.equal((await owner('GET', '/api/state')).body.budget.reservedUsd, 0, 'blocked call leaves no reservation');
  });
});

test('model provider and model are server-owned, and the second provider uses the existing budget and audit path', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const before = (await owner('GET', '/api/state')).body;
    const configuredAgent = before.agents.find((candidate) => candidate.agentId === 'agent_support');
    assert.equal(configuredAgent.provider, 'anthropic');
    assert.equal(configuredAgent.model, 'configured-anthropic-model');

    const action = {
      args: { maxOutputTokens: 12, prompt: 'Draft a safe customer reply.' },
      model: 'request-body-model-must-be-ignored',
      provider: 'openai',
      tool: 'llm.generate'
    };
    const proposed = await agent('POST', '/api/v1/actions', action);
    assert.equal(proposed.status, 201);
    const run = await agent('POST', `/api/v1/actions/${proposed.body.decision.decisionId}/execute`, action);
    assert.equal(run.status, 200);
    assert.equal(run.body.result.provider, 'simulated');
    assert.equal(run.body.result.model, 'simulator-anthropic', 'request-body provider and model are ignored');

    const after = (await owner('GET', '/api/state')).body;
    const events = after.ledger.events.filter((event) => event.correlationId === proposed.body.decision.decisionId);
    const reserved = events.find((event) => event.type === 'usage_reserved');
    const reconciled = events.find((event) => event.type === 'usage_reconciled');
    assert.ok(reserved && reconciled, 'the second provider follows the same reserve and reconcile ledger path');
    assert.ok([...events].reverse().indexOf(reserved) < [...events].reverse().indexOf(reconciled), 'budget is reserved before model usage is reconciled');
    assert.equal(reconciled.payload.model, 'simulator-anthropic');
    assert.equal(reconciled.payload.provider, 'simulated');
  }, {
    agentModelConfigurations: {
      agent_support: { model: 'configured-anthropic-model', provider: 'anthropic' }
    }
  });
});

test('an owner cannot select a provider or model through the registration request body', async () => {
  await withMaiam(async ({ owner }) => {
    const created = await owner('POST', '/api/agents', {
      agentId: 'agent_body_override',
      budgetUsd: 0.02,
      displayName: 'Body override attempt',
      model: 'request-body-model-must-be-ignored',
      provider: 'anthropic',
      tools: ['llm.generate']
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.agent.provider, 'openai');
    assert.equal(created.body.agent.model, 'gpt-4.1');
  });
});

test('sub-agents cannot escalate privileges, and the kill switch cascades', async () => {
  await withMaiam(async ({ agent, call, owner }) => {
    const escalate = await agent('POST', '/api/v1/agents/delegate', { tools: ['db.drop_table'], budgetUsd: 0.01 });
    assert.equal(escalate.status, 403);

    const child = await agent('POST', '/api/v1/agents/delegate', { displayName: 'Lookup helper', tools: ['crm.lookup'], budgetUsd: 0.01 });
    assert.equal(child.status, 201);
    assert.equal(child.body.agent.parentId, 'agent_support');

    await owner('POST', '/api/agents/agent_support/suspend');
    const res = await call('POST', '/api/v1/actions', { body: { tool: 'crm.lookup', args: {} }, key: child.body.apiKey });
    assert.equal(res.body.decision.decision, 'block');
    assert.match(res.body.decision.reason, /suspended/);
  });
});

test('the ledger stays verifiable and the owner console requires a session', async () => {
  await withMaiam(async ({ agent, call, owner }) => {
    await agent('POST', '/api/v1/actions', email);
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await owner('GET', '/api/state')).body.ledger.verified, true);
  });
});

test('checkout refuses to run without a Mollie test key', async () => {
  await withMaiam(async ({ owner, base }) => {
    assert.equal((await owner('POST', '/api/billing/checkout')).status, 503);
    const forged = await fetch(`${base}/api/billing/webhook`, { body: 'id=tr_forged', method: 'POST' });
    assert.equal(forged.status, 200);
    assert.equal((await owner('GET', '/api/state')).body.billing.plan, 'free', 'a webhook never grants by itself');
  });
});

test('static assets and request limits', async () => {
  await withMaiam(async ({ agent, base }) => {
    assert.equal((await fetch(`${base}/assets/maiam-sentinel.png`)).status, 200);
    assert.equal((await agent('POST', '/api/v1/actions', { tool: 'x'.repeat(70000) })).status, 413);
  });
});

test('MCP calls pass through the MAIAM action gate', async () => {
  await withMaiam(async ({ agent, call, types }) => {
    const listed = await agent('POST', '/mcp', { id: 1, jsonrpc: '2.0', method: 'tools/list' });
    assert.equal(listed.status, 200);
    assert.ok(listed.body.result.tools.some((tool) => tool.name === 'crm.lookup'));

    const allowed = await agent('POST', '/mcp', { id: 2, jsonrpc: '2.0', method: 'tools/call', params: { arguments: { customer: 'ACME GmbH' }, name: 'crm.lookup' } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.result.structuredContent.result.simulated, true);

    const waiting = await agent('POST', '/mcp', { id: 3, jsonrpc: '2.0', method: 'tools/call', params: { arguments: { to: 'customer@example.com' }, name: 'email.send' } });
    assert.equal(waiting.body.result.structuredContent.decision.decision, 'approval_required');

    const blocked = await agent('POST', '/mcp', { id: 4, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'db.drop_table' } });
    assert.equal(blocked.body.result.isError, true);
    assert.ok((await types()).includes('execution_succeeded'));
    assert.equal((await call('POST', '/mcp', { body: { id: 5, jsonrpc: '2.0', method: 'tools/list' } })).status, 401);
  });
});

test('framework metadata is owner-set, inherited by sub-agents, and written to the shared ledger', async () => {
  await withMaiam(async ({ call, owner }) => {
    const created = await owner('POST', '/api/agents', {
      agentId: 'agent_openai_demo', budgetUsd: 0.02, displayName: 'OpenAI refund demo', framework: 'openai-agents-sdk', tools: ['payments.refund']
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.agent.framework, 'openai-agents-sdk');

    const action = { tool: 'payments.refund', args: { amountEur: 60 } };
    assert.equal((await call('POST', '/api/v1/actions', { body: action, key: created.body.apiKey })).body.decision.decision, 'allow');
    const child = await call('POST', '/api/v1/agents/delegate', {
      body: { budgetUsd: 0.005, displayName: 'Child', framework: 'plain-python', tools: ['payments.refund'] }, key: created.body.apiKey
    });
    assert.equal(child.status, 201);
    assert.equal(child.body.agent.framework, 'openai-agents-sdk', 'agents cannot self-assign framework metadata when delegating');

    const state = (await owner('GET', '/api/state')).body;
    assert.equal(state.agents.find((agent) => agent.agentId === 'agent_openai_demo').framework, 'openai-agents-sdk');
    const event = state.ledger.events.find((entry) => entry.type === 'policy_evaluated' && entry.agentId === 'agent_openai_demo');
    assert.equal(event.payload.framework, 'openai-agents-sdk');
  });
});

test('owner can revoke tools: it cascades to sub-agents and kills approved-but-unrun decisions', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const child = await agent('POST', '/api/v1/agents/delegate', { displayName: 'Helper', tools: ['crm.lookup'], budgetUsd: 0.01 });
    const { body } = await agent('POST', '/api/v1/actions', email);
    const id = body.decision.decisionId;
    await owner('POST', `/api/decisions/${id}/approve`);

    assert.equal((await agent('POST', '/api/agents/agent_support/tools', { tool: 'email.send', enabled: false })).status, 401, 'agents cannot edit access');
    assert.equal((await owner('POST', '/api/agents/agent_support/tools', { tool: 'email.send', enabled: false })).status, 200);
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 403, 'approval does not outlive revoked access');

    assert.equal((await owner('POST', '/api/agents/agent_support/tools', { tool: 'crm.lookup', enabled: false })).status, 200);
    const state = (await owner('GET', '/api/state')).body;
    assert.deepEqual(state.agents.find((a) => a.parentId).tools, [], 'revocation cascaded to the sub-agent');

    const regrant = await owner('POST', `/api/agents/${child.body.agent.agentId}/tools`, { tool: 'crm.lookup', enabled: true });
    assert.equal(regrant.status, 403, 'a sub-agent cannot be granted what its parent lacks');
  });
});

test('state exposes the server-computed policy outcome for each tool', async () => {
  await withMaiam(async ({ owner }) => {
    const { tools } = (await owner('GET', '/api/state')).body;
    assert.deepEqual(Object.fromEntries(tools.map((t) => [t.tool, t.outcome])), {
      'crm.lookup': 'allow', 'db.drop_table': 'block', 'email.send': 'approval_required', 'llm.generate': 'allow', 'payments.refund': 'block'
    });
  });
});

test('only the owner can version argument-aware policy rules, and every update is audited', async () => {
  await withMaiam(async ({ agent, owner }) => {
    assert.equal((await agent('PUT', '/api/policy/rules', { rules: refundPolicy })).status, 401, 'an agent cannot edit company policy');

    const updated = await owner('PUT', '/api/policy/rules', { rules: refundPolicy });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.version, 'policy-2');

    for (const [amountEur, expected] of [[60, 'allow'], [250, 'approval_required'], [5000, 'block']]) {
      const proposed = await agent('POST', '/api/v1/actions', { tool: 'payments.refund', args: { amountEur } });
      assert.equal(proposed.status, 201);
      assert.equal(proposed.body.decision.decision, expected, `EUR ${amountEur} follows the central policy`);
      assert.equal(proposed.body.decision.policyVersion, 'policy-2');
    }

    const defaultDenied = await agent('POST', '/api/v1/actions', { tool: 'payments.refund', args: { amountEur: -1 } });
    assert.equal(defaultDenied.body.decision.decision, 'block');
    assert.equal(defaultDenied.body.decision.ruleId, null, 'an unmatched action defaults to deny');

    const state = (await owner('GET', '/api/state')).body;
    assert.equal(state.policy.version, 'policy-2');
    const event = state.ledger.events.find((entry) => entry.type === 'policy_rules_updated');
    assert.equal(event.policyVersion, 'policy-2');
    assert.equal(event.payload.version, 'policy-2');
    assert.deepEqual(event.payload.rules, refundPolicy);
  });
});

test('a policy change invalidates a pending approval from the earlier version', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const proposed = await agent('POST', '/api/v1/actions', email);
    assert.equal(proposed.body.decision.policyVersion, 'policy-1');
    await owner('PUT', '/api/policy/rules', { rules: refundPolicy });
    assert.equal((await owner('POST', `/api/decisions/${proposed.body.decision.decisionId}/approve`)).status, 409);
  });
});

test('SQLite keeps agent identity, policy version, decisions, and a verifiable ledger after a restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-persistence-'));
  const databasePath = join(directory, 'maiam.sqlite');
  let server;
  let seeded;
  let seedCallbacks = 0;

  const start = async () => {
    server = createMaiamServer({
      databasePath,
      onSeed: (value) => {
        seedCallbacks += 1;
        assert.ok(value, 'the development bootstrap receives a newly-created identity only');
        seeded ??= value;
      },
      ownerToken: 'restart-owner-token'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => new Promise((resolve) => server.close(resolve));

  try {
    const firstBase = await start();
    const proposed = await fetch(`${firstBase}/api/v1/actions`, {
      body: JSON.stringify(email),
      headers: { authorization: `Bearer ${seeded.apiKey}`, 'content-type': 'application/json' },
      method: 'POST'
    });
    assert.equal(proposed.status, 201);
    const firstDecision = (await proposed.json()).decision;

    const firstOwnerLogin = await fetch(`${firstBase}/login?token=restart-owner-token`, { redirect: 'manual' });
    const firstOwnerCookie = firstOwnerLogin.headers.get('set-cookie').split(';')[0];
    const policyUpdate = await fetch(`${firstBase}/api/policy/rules`, {
      body: JSON.stringify({ rules: refundPolicy }),
      headers: { cookie: firstOwnerCookie, 'content-type': 'application/json' },
      method: 'PUT'
    });
    assert.equal(policyUpdate.status, 200);
    await stop();

    const secondBase = await start();
    assert.equal(seedCallbacks, 1, 'an existing seeded agent does not trigger bootstrap again');
    const lookup = await fetch(`${secondBase}/api/v1/actions/${firstDecision.decisionId}`, {
      headers: { authorization: `Bearer ${seeded.apiKey}` }
    });
    assert.equal(lookup.status, 200, 'the original hashed agent key authenticates after restart');

    const ownerLogin = await fetch(`${secondBase}/login?token=restart-owner-token`, { redirect: 'manual' });
    const ownerCookie = ownerLogin.headers.get('set-cookie').split(';')[0];
    const state = await fetch(`${secondBase}/api/state`, { headers: { cookie: ownerCookie } });
    const persistedState = await state.json();
    assert.equal(persistedState.ledger.verified, true, 'the persisted hash chain still verifies');
    assert.ok(persistedState.decisions.some((decision) => decision.decisionId === firstDecision.decisionId));
    assert.equal(persistedState.policy.version, 'policy-2', 'the policy version survives restart');
    assert.deepEqual(persistedState.policy.rules, refundPolicy, 'the policy rules survive restart');

    const refund = await fetch(`${secondBase}/api/v1/actions`, {
      body: JSON.stringify({ tool: 'payments.refund', args: { amountEur: 60 } }),
      headers: { authorization: `Bearer ${seeded.apiKey}`, 'content-type': 'application/json' },
      method: 'POST'
    });
    assert.equal((await refund.json()).decision.decision, 'allow', 'the restarted server enforces the persisted policy');

    await stop();
    const database = await readFile(databasePath);
    assert.equal(database.includes(Buffer.from(seeded.apiKey)), false, 'SQLite never stores the plaintext agent key');
  } finally {
    if (server?.listening) await stop();
    await rm(directory, { force: true, recursive: true });
  }
});
