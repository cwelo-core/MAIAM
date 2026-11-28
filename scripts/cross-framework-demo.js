// Local hackathon demo only. It creates short-lived demo agents in memory and never writes their keys.
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';

import { MaiamRefusal, governedAction } from '../examples/governed-action.mjs';
import { createRefundTool } from '../examples/openai-agents-function-tool.mjs';

const baseUrl = (process.env.MAIAM_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const ownerToken = process.env.MAIAM_OWNER_TOKEN;
const python = process.env.PYTHON ?? 'python';
if (!ownerToken || process.env.MAIAM_DEMO_ALLOW_POLICY_REPLACE !== '1') {
  throw new Error('Set MAIAM_OWNER_TOKEN and MAIAM_DEMO_ALLOW_POLICY_REPLACE=1 before running this local demo.');
}

const refundRules = [
  { id: 'demo-refund-over-1000-block', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 1000 }], decision: 'block', reason: 'Refunds above EUR 1,000 are blocked by company policy.' },
  { id: 'demo-refund-over-100-approval', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 100 }], decision: 'approval_required', reason: 'Refunds above EUR 100 need owner approval.' },
  { id: 'demo-refund-up-to-100-allow', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>=', value: 0 }, { field: 'amountEur', operator: '<=', value: 100 }], decision: 'allow', reason: 'Refunds up to EUR 100 are pre-authorised.' },
  { id: 'demo-model-allow', agentIds: ['*'], tools: ['llm.generate'], decision: 'allow', reason: 'Model calls proceed only while the reserved budget fits.' }
];

async function json(path, { body, headers = {}, method = 'GET' } = {}) {
  const response = await fetch(baseUrl + path, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
    method
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status}).`);
  return { payload, response };
}

async function pythonRefund({ agentKey, amount, decisionId }) {
  const args = decisionId ? ['execute-approved', 'ACME GmbH', String(amount), decisionId] : ['refund', 'ACME GmbH', String(amount)];
  return new Promise((resolve, reject) => {
    const child = spawn(python, ['examples/plain_python_refund_tool.py', ...args], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, MAIAM_AGENT_KEY: agentKey, MAIAM_URL: baseUrl },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let error = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { error += chunk; });
    child.on('error', () => reject(new Error('Python 3 is required for the plain-Python demo wrapper.')));
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(error.trim() || 'MAIAM refused the Python tool action.'));
      try { resolve(JSON.parse(output)); } catch { reject(new Error('Python wrapper returned invalid JSON.')); }
    });
  });
}

const agentHeaders = (apiKey) => ({ authorization: `Bearer ${apiKey}` });
const suffix = randomBytes(3).toString('hex');
const login = await fetch(`${baseUrl}/login?token=${encodeURIComponent(ownerToken)}`, { redirect: 'manual' });
if (!login.ok) throw new Error('Could not create an owner session. Start MAIAM with the same MAIAM_OWNER_TOKEN.');
const ownerCookie = login.headers.get('set-cookie')?.split(';')[0];
const ownerHeaders = { cookie: ownerCookie };

await json('/api/policy/rules', { body: { rules: refundRules }, headers: ownerHeaders, method: 'PUT' });
const register = async (framework, label) => (await json('/api/agents', {
  body: { agentId: `agent_demo_${label}_${suffix}`, budgetUsd: 0.02, displayName: `${label} refund demo`, framework, tools: ['payments.refund', 'llm.generate'] },
  headers: ownerHeaders,
  method: 'POST'
})).payload;
const openai = await register('openai-agents-sdk', 'openai');
const pythonAgent = await register('plain-python', 'python');
const openaiTool = createRefundTool({ agentKey: openai.apiKey, baseUrl });

console.log('\nMAIAM cross-framework authority demo\n');
console.log('1. EUR 60 is executed by both wrappers.');
console.log('   OpenAI:', (await openaiTool.execute({ amountEur: 60, customer: 'ACME GmbH' })).status);
console.log('   Python:', (await pythonRefund({ agentKey: pythonAgent.apiKey, amount: 60 })).result?.simulated ? 'executed' : 'completed');

console.log('\n2. EUR 250 waits for the accountable owner in both wrappers.');
const openaiWaiting = await openaiTool.execute({ amountEur: 250, customer: 'ACME GmbH' });
const pythonWaiting = await pythonRefund({ agentKey: pythonAgent.apiKey, amount: 250 });
if (process.env.MAIAM_DEMO_AUTO_APPROVE === '1') {
  // Test-only convenience: still authenticates as the owner and uses the normal review endpoint.
  await json(`/api/decisions/${openaiWaiting.decision.decisionId}/approve`, { headers: ownerHeaders, method: 'POST' });
  await json(`/api/decisions/${pythonWaiting.decision.decisionId}/approve`, { headers: ownerHeaders, method: 'POST' });
  console.log('   Owner approval supplied through the normal review endpoint for this local rehearsal.');
} else {
  console.log(`   Approve ${openaiWaiting.decision.decisionId} and ${pythonWaiting.decision.decisionId} in the dashboard, then press Enter here.`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  await prompt.question('   Waiting for owner approval… ');
  prompt.close();
}
console.log('   OpenAI:', (await openaiTool.executeAfterApproval({ amountEur: 250, customer: 'ACME GmbH', decisionId: openaiWaiting.decision.decisionId })).status);
console.log('   Python:', (await pythonRefund({ agentKey: pythonAgent.apiKey, amount: 250, decisionId: pythonWaiting.decision.decisionId })).result?.simulated ? 'executed' : 'completed');

console.log('\n3. EUR 5,000 is blocked before either framework can run it.');
for (const [name, invoke] of [
  ['OpenAI', () => openaiTool.execute({ amountEur: 5000, customer: 'ACME GmbH' })],
  ['Python', () => pythonRefund({ agentKey: pythonAgent.apiKey, amount: 5000 })]
]) {
  try { await invoke(); } catch { console.log(`   ${name}: blocked`); }
}

console.log('\n4. The OpenAI-labelled agent attempts a runaway model call; MAIAM blocks the budget reservation before dispatch.');
try {
  await governedAction({
    action: { args: { maxOutputTokens: 900000, prompt: 'Write a very long report.' }, tool: 'llm.generate' },
    agentKey: openai.apiKey,
    baseUrl
  });
} catch (error) {
  if (!(error instanceof MaiamRefusal)) throw error;
  console.log('   Budget cap hit; no model call was dispatched.');
}
console.log('\nOpen the Audit log: every event is in the same ledger, with framework set by MAIAM from the registered agent identity.');
