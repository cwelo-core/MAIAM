import { createHash, randomUUID } from 'node:crypto';

export const Decision = Object.freeze({
  ALLOW: 'allow',
  BLOCK: 'block',
  APPROVAL_REQUIRED: 'approval_required'
});

function canonicalize(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Action data must not contain non-finite numbers.');
    }

    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }

  if (typeof value === 'object' && value) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(',')}}`;
  }

  throw new TypeError('Action data must be JSON-compatible.');
}

export function actionDigest(action) {
  return createHash('sha256').update(canonicalize(action)).digest('hex');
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

export function approveDecision({ decision, approverId, action, now = new Date() }) {
  if (decision.decision !== Decision.APPROVAL_REQUIRED) {
    throw new Error('Only approval-required decisions can be approved.');
  }

  if (new Date(decision.expiresAt) <= now) {
    throw new Error('Decision has expired.');
  }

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

  return decision.decision === Decision.ALLOW
    || (decision.decision === Decision.APPROVAL_REQUIRED && decision.status === 'approved');
}
