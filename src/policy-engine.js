import { randomUUID } from 'node:crypto';

import { digest } from './canonical.js';

export const Decision = Object.freeze({
  ALLOW: 'allow',
  BLOCK: 'block',
  APPROVAL_REQUIRED: 'approval_required'
});

export function actionDigest(action) {
  return digest(action);
}

function matches(value, permittedValues) {
  return permittedValues.includes('*') || permittedValues.includes(value);
}

function matchingRule(action, rules) {
  return rules.find((rule) => (
    matches(action.agentId, rule.agentIds)
    && matches(action.tool, rule.tools)
    && matches(action.risk, rule.risks)
  ));
}

export function evaluateAction({ action, rules, policyVersion, now = new Date(), ttlMs = 300_000 }) {
  const rule = matchingRule(action, rules);
  const decision = rule?.decision ?? Decision.BLOCK;
  const actionHash = actionDigest(action);
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

  return Object.freeze({
    actionDigest: actionHash,
    decision,
    decisionId: randomUUID(),
    expiresAt,
    policyVersion,
    reason: rule?.reason ?? 'No matching backend policy rule.',
    status: decision === Decision.APPROVAL_REQUIRED ? 'pending_approval' : 'final'
  });
}

export class DecisionStateError extends Error {}

function assertPendingApproval(decision, now) {
  if (decision.decision !== Decision.APPROVAL_REQUIRED) {
    throw new DecisionStateError('Only approval-required decisions can be reviewed.');
  }
  if (decision.status !== 'pending_approval') {
    throw new DecisionStateError(`Decision is already ${decision.status}.`);
  }
  if (new Date(decision.expiresAt) <= now) {
    throw new DecisionStateError('Decision has expired.');
  }
}

export function rejectDecision({ decision, reviewerId, now = new Date() }) {
  assertPendingApproval(decision, now);
  return Object.freeze({ ...decision, reviewedAt: now.toISOString(), approverId: reviewerId, status: 'rejected' });
}

// Execution is single use: the caller swaps the stored decision for this one before running the tool.
export function consumeDecision({ decision, now = new Date() }) {
  return Object.freeze({ ...decision, consumedAt: now.toISOString(), status: 'consumed' });
}

export function approveDecision({ decision, approverId, action, now = new Date() }) {
  assertPendingApproval(decision, now);

  if (decision.actionDigest !== actionDigest(action)) {
    throw new Error('Approval action does not match the policy decision.');
  }

  return Object.freeze({
    ...decision,
    approvedAt: now.toISOString(),
    approverId,
    status: 'approved'
  });
}

export function mayExecute({ decision, action, now = new Date() }) {
  if (new Date(decision.expiresAt) <= now) {
    return false;
  }

  if (decision.actionDigest !== actionDigest(action)) {
    return false;
  }

  return (decision.decision === Decision.ALLOW && decision.status === 'final')
    || (decision.decision === Decision.APPROVAL_REQUIRED && decision.status === 'approved');
}
