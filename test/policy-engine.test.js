import assert from 'node:assert/strict';
import test from 'node:test';

import { Decision, approveDecision, evaluateAction, mayExecute } from '../src/policy-engine.js';

const now = new Date('2026-11-28T12:00:00.000Z');

function action(overrides = {}) {
  return {
    agentId: 'agent_support',
    args: { recipient: 'customer@example.com' },
    risk: 'high',
    tool: 'send_email',
    ...overrides
  };
}

test('a blocked action is not executable', () => {
  const proposedAction = action();
  const decision = evaluateAction({
    action: proposedAction,
    now,
    policyVersion: '2026-11-28.1',
    rules: [{ agentIds: ['*'], decision: Decision.BLOCK, reason: 'High-risk email is disabled.', risks: ['high'], tools: ['send_email'] }]
  });

  assert.equal(decision.decision, Decision.BLOCK);
  assert.equal(mayExecute({ action: proposedAction, decision, now }), false);
});

test('approval binds to the exact action arguments', () => {
  const proposedAction = action();
  const decision = evaluateAction({
    action: proposedAction,
    now,
    policyVersion: '2026-11-28.1',
    rules: [{ agentIds: ['agent_support'], decision: Decision.APPROVAL_REQUIRED, reason: 'Reviewer sign-off required.', risks: ['high'], tools: ['send_email'] }]
  });

  const approved = approveDecision({ action: proposedAction, approverId: 'owner_123', decision, now });
  assert.equal(mayExecute({ action: proposedAction, decision: approved, now }), true);
  assert.equal(mayExecute({ action: action({ args: { recipient: 'other@example.com' } }), decision: approved, now }), false);
});

test('the engine defaults to block when no server policy matches', () => {
  const proposedAction = action({ risk: 'medium' });
  const decision = evaluateAction({
    action: proposedAction,
    now,
    policyVersion: '2026-11-28.1',
    rules: []
  });

  assert.equal(decision.decision, Decision.BLOCK);
  assert.equal(decision.reason, 'No matching backend policy rule.');
});
