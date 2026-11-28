import { randomUUID } from 'node:crypto';

import { digest } from './canonical.js';

export const Decision = Object.freeze({
  ALLOW: 'allow',
  BLOCK: 'block',
  APPROVAL_REQUIRED: 'approval_required'
});

export class PolicyValidationError extends Error {}

const DECISIONS = new Set(Object.values(Decision));
const ARGUMENT_OPERATORS = new Set(['equals', 'in', '>', '>=', '<', '<=']);
const RULE_ID = /^[a-z][a-z0-9_-]{1,63}$/;
const ARGUMENT_FIELD = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;
const MAX_RULES = 100;

function isScalar(value) {
  return value === null || ['boolean', 'number', 'string'].includes(typeof value);
}

function assertScalar(value, label) {
  if (!isScalar(value) || (typeof value === 'number' && !Number.isFinite(value))) {
    throw new PolicyValidationError(`${label} must be a string, boolean, null, or finite number.`);
  }
}

function normalizeScope(value, label) {
  const values = value ?? ['*'];
  if (!Array.isArray(values) || values.length === 0 || values.length > 100 || values.some((item) => typeof item !== 'string' || item.length === 0 || item.length > 100)) {
    throw new PolicyValidationError(`${label} must be a non-empty list of short strings.`);
  }
  return Object.freeze([...new Set(values)]);
}

function normalizeArgumentCondition(condition) {
  if (!condition || typeof condition !== 'object' || Array.isArray(condition)) {
    throw new PolicyValidationError('Each argument condition must be an object.');
  }
  const { field, operator, value } = condition;
  if (typeof field !== 'string' || !ARGUMENT_FIELD.test(field)) {
    throw new PolicyValidationError('Argument condition field must be a top-level argument name.');
  }
  if (!ARGUMENT_OPERATORS.has(operator)) {
    throw new PolicyValidationError('Argument condition operator is not supported.');
  }
  if (operator === 'in') {
    if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
      throw new PolicyValidationError('The in operator needs a non-empty list of values.');
    }
    value.forEach((item) => assertScalar(item, 'An in value'));
    return Object.freeze({ field, operator, value: Object.freeze([...value]) });
  }
  if (['>', '>=', '<', '<='].includes(operator)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new PolicyValidationError(`The ${operator} operator needs a finite numeric value.`);
    }
  } else {
    assertScalar(value, 'An equals value');
  }
  return Object.freeze({ field, operator, value });
}

// Policy is data, but its shape is deliberately constrained so evaluation stays deterministic.
export function normalizePolicyRules(rules) {
  if (!Array.isArray(rules) || rules.length > MAX_RULES) {
    throw new PolicyValidationError(`rules must contain at most ${MAX_RULES} rules.`);
  }
  const ids = new Set();
  return Object.freeze(rules.map((rule) => {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new PolicyValidationError('Each rule must be an object.');
    const { agentIds, arguments: argumentConditions = [], decision, id, reason, tools } = rule;
    if (typeof id !== 'string' || !RULE_ID.test(id) || ids.has(id)) {
      throw new PolicyValidationError('Each rule needs a unique lowercase id.');
    }
    ids.add(id);
    if (!DECISIONS.has(decision)) throw new PolicyValidationError('Rule decision must be allow, approval_required, or block.');
    if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > 280) {
      throw new PolicyValidationError('Rule reason must be a short explanation.');
    }
    if (!Array.isArray(argumentConditions) || argumentConditions.length > 20) {
      throw new PolicyValidationError('arguments must be a list of at most 20 conditions.');
    }
    return Object.freeze({
      agentIds: normalizeScope(agentIds, 'agentIds'),
      arguments: Object.freeze(argumentConditions.map(normalizeArgumentCondition)),
      decision,
      id,
      reason: reason.trim(),
      tools: normalizeScope(tools, 'tools')
    });
  }));
}

export function actionDigest(action) {
  return digest(action);
}

function matches(value, permittedValues = ['*']) {
  return permittedValues.includes('*') || permittedValues.includes(value);
}

function conditionMatches(args, condition) {
  const actual = args[condition.field];
  switch (condition.operator) {
    case 'equals': return Object.is(actual, condition.value);
    case 'in': return condition.value.some((value) => Object.is(actual, value));
    case '>': return typeof actual === 'number' && Number.isFinite(actual) && actual > condition.value;
    case '>=': return typeof actual === 'number' && Number.isFinite(actual) && actual >= condition.value;
    case '<': return typeof actual === 'number' && Number.isFinite(actual) && actual < condition.value;
    case '<=': return typeof actual === 'number' && Number.isFinite(actual) && actual <= condition.value;
    default: return false;
  }
}

function matchingRule(action, rules) {
  return rules.find((rule) => (
    matches(action.agentId, rule.agentIds)
    && matches(action.tool, rule.tools)
    && (rule.arguments ?? []).every((condition) => conditionMatches(action.args, condition))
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
    ruleId: rule?.id ?? null,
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

export function mayExecute({ decision, action, now = new Date(), policyVersion }) {
  if (new Date(decision.expiresAt) <= now) {
    return false;
  }

  if (policyVersion !== undefined && decision.policyVersion !== policyVersion) {
    return false;
  }

  if (decision.actionDigest !== actionDigest(action)) {
    return false;
  }

  return (decision.decision === Decision.ALLOW && decision.status === 'final')
    || (decision.decision === Decision.APPROVAL_REQUIRED && decision.status === 'approved');
}
