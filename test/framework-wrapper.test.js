import assert from 'node:assert/strict';
import test from 'node:test';

import { MaiamRefusal, executeApprovedAction, governedAction } from '../examples/governed-action.mjs';

const action = { args: { amountEur: 60, customer: 'ACME GmbH' }, tool: 'payments.refund' };
const json = (status, body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

test('framework wrappers fail closed unless MAIAM explicitly allows or approves the exact action', async () => {
  const calls = [];
  const allowed = await governedAction({
    action, agentKey: '', baseUrl: 'http://maiam.test',
    fetchImpl: async (url, options) => {
      calls.push([url.pathname, options.method]);
      return calls.length === 1
        ? json(201, { decision: { decision: 'allow', decisionId: 'decision-1' }, executable: true })
        : json(200, { decisionId: 'decision-1', result: { simulated: true } });
    }
  });
  assert.equal(allowed.status, 'executed');
  assert.deepEqual(calls, [['/api/v1/actions', 'POST'], ['/api/v1/actions/decision-1/execute', 'POST']]);

  let blockedCalls = 0;
  await assert.rejects(() => governedAction({
    action, agentKey: '', baseUrl: 'http://maiam.test',
    fetchImpl: async () => { blockedCalls += 1; return json(201, { decision: { decision: 'block' }, executable: false }); }
  }), MaiamRefusal);
  assert.equal(blockedCalls, 1, 'a blocked proposal never reaches execute');

  await assert.rejects(() => governedAction({
    action, agentKey: '', baseUrl: 'http://maiam.test', fetchImpl: async () => { throw new Error('offline'); }
  }), /unreachable/);

  const approvedCalls = [];
  const approved = await executeApprovedAction({
    action, agentKey: '', baseUrl: 'http://maiam.test', decisionId: 'decision-2',
    fetchImpl: async (url, options) => {
      approvedCalls.push([url.pathname, options.method]);
      return approvedCalls.length === 1
        ? json(200, { decision: { status: 'approved' }, executable: true })
        : json(200, { decisionId: 'decision-2', result: { simulated: true } });
    }
  });
  assert.equal(approved.status, 'executed');
  assert.deepEqual(approvedCalls, [['/api/v1/actions/decision-2', 'GET'], ['/api/v1/actions/decision-2/execute', 'POST']]);

  let approvalCalls = 0;
  await assert.rejects(() => executeApprovedAction({
    action, agentKey: '', baseUrl: 'http://maiam.test', decisionId: 'decision-2',
    fetchImpl: async () => { approvalCalls += 1; return json(200, { decision: { status: 'pending_approval' }, executable: false }); }
  }), MaiamRefusal);
  assert.equal(approvalCalls, 1, 'a pending approval never reaches execute');
});
