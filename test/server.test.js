import assert from 'node:assert/strict';
import test from 'node:test';

import { createMaiamServer } from '../src/server.js';

async function withServer(run) {
  const server = createMaiamServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('approval is recorded server-side before an action becomes executable', async () => {
  await withServer(async (baseUrl) => {
    const action = {
      agentId: 'agent_support',
      args: { recipient: 'customer@example.com' },
      risk: 'high',
      tool: 'send_email'
    };
    const evaluation = await fetch(`${baseUrl}/api/policy/evaluate`, {
      body: JSON.stringify({ action }),
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    });
    const evaluationBody = await evaluation.json();

    assert.equal(evaluation.status, 201);
    assert.equal(evaluationBody.executable, false);
    assert.equal(evaluationBody.decision.decision, 'approval_required');

    const approval = await fetch(`${baseUrl}/api/policy/approve`, {
      body: JSON.stringify({ approverId: 'workspace_owner', decisionId: evaluationBody.decision.decisionId }),
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    });
    const approvalBody = await approval.json();

    assert.equal(approval.status, 200);
    assert.equal(approvalBody.executable, true);

    const audit = await fetch(`${baseUrl}/api/audit`);
    const auditBody = await audit.json();
    assert.deepEqual(auditBody.events.map((event) => event.type), ['policy_evaluated', 'approval_recorded']);
  });
});
