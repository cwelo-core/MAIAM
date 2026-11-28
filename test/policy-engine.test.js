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
    rules: [{ id: 'email-disabled', agentIds: ['*'], decision: Decision.BLOCK, reason: 'Email is disabled.', tools: ['send_email'] }]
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
    rules: [{ id: 'email-review', agentIds: ['agent_support'], decision: Decision.APPROVAL_REQUIRED, reason: 'Reviewer sign-off required.', tools: ['send_email'] }]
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

test('first matching policy rule enforces refund thresholds from action arguments', () => {
  const rules = [
    { id: 'refund-over-1000-block', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 1000 }], decision: Decision.BLOCK, reason: 'Over EUR 1,000 is blocked.' },
    { id: 'refund-over-100-approval', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 100 }], decision: Decision.APPROVAL_REQUIRED, reason: 'Over EUR 100 needs approval.' },
    { id: 'refund-up-to-100-allow', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>=', value: 0 }, { field: 'amountEur', operator: '<=', value: 100 }], decision: Decision.ALLOW, reason: 'Up to EUR 100 is pre-authorised.' }
  ];
  const decide = (amountEur) => evaluateAction({ action: action({ args: { amountEur }, tool: 'payments.refund' }), now, policyVersion: 'policy-1', rules });

  assert.equal(decide(60).decision, Decision.ALLOW);
  assert.equal(decide(250).decision, Decision.APPROVAL_REQUIRED);
  assert.equal(decide(5000).decision, Decision.BLOCK);
  assert.equal(decide(-1).decision, Decision.BLOCK, 'unmatched actions fail closed');
});

test('policy rules support agent and tool scopes plus every documented argument operator', () => {
  const cases = [
    { actual: 11, expected: '>', value: 10 },
    { actual: 10, expected: '>=', value: 10 },
    { actual: 9, expected: '<', value: 10 },
    { actual: 10, expected: '<=', value: 10 }
  ];
  for (const { actual, expected, value } of cases) {
    const decision = evaluateAction({
      action: action({ agentId: 'agent_refunds', args: { amountEur: actual }, tool: 'payments.refund' }),
      now,
      policyVersion: 'policy-1',
      rules: [{ id: `numeric-${expected.replace(/[^a-z]/g, 'n')}`, agentIds: ['agent_refunds'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: expected, value }], decision: Decision.ALLOW, reason: 'Numeric match.' }]
    });
    assert.equal(decision.decision, Decision.ALLOW, `${expected} matches without numeric coercion`);
  }

  const scoped = evaluateAction({
    action: action({ agentId: 'agent_refunds', args: { currency: 'EUR', reason: 'duplicate' }, tool: 'payments.refund' }),
    now,
    policyVersion: 'policy-1',
    rules: [{ id: 'refund-eur-duplicate', agentIds: ['agent_refunds'], tools: ['payments.refund'], arguments: [{ field: 'currency', operator: 'equals', value: 'EUR' }, { field: 'reason', operator: 'in', value: ['duplicate', 'fraud'] }], decision: Decision.ALLOW, reason: 'Scoped match.' }]
  });
  assert.equal(scoped.decision, Decision.ALLOW);
});
