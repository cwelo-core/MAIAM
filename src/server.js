import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { AgentRegistry } from './agent-registry.js';
import { AuditLedger } from './audit-ledger.js';
import { digest } from './canonical.js';
import { isStoreBusyError, SqlitePersistence } from './persistence.js';
import { generate, llmMode } from './llm.js';
import { createPayment, fetchPayment, mollieConfigured } from './mollie.js';
import {
  Decision, DecisionStateError, PolicyValidationError, actionDigest, approveDecision, consumeDecision, evaluateAction, mayExecute, normalizePolicyRules, rejectDecision
} from './policy-engine.js';
import { riskOf, toolCatalog } from './tools.js';
import { BudgetExceededError, createRateCard, createUsageBudget } from './usage-budget.js';
import { previewWorkforce, WorkforceInputError } from './workforce-preview.js';
import { readSlackMembers, SlackReadError } from './slack-reader.js';
import {
  applyOffboardingAttest, applyOffboardingManual, applyOffboardingReadback, applyOffboardingRetry,
  boardBucket, boardCounts, initialOffboardingSteps
} from '../public/offboarding.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_ID = 'workspace_owner';
const MAX_BODY_BYTES = 64 * 1024;
const MAX_DECISIONS = 500;
const SLACK_PREVIEW_MAX_AGE = 24 * 60 * 60 * 1000;
const WORKFORCE_PROPOSAL_TTL = 10 * 60 * 1000;
const PLANS = { free: { label: 'Free', workspaceUsd: 0.25 }, pro: { label: 'Pro', priceEur: 29, workspaceUsd: 25 } };
const DEFAULT_POLICY_RULES = normalizePolicyRules([
  { id: 'refund-over-1000-block', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 1000 }], decision: Decision.BLOCK, reason: 'Refunds above EUR 1,000 are blocked by company policy.' },
  { id: 'refund-over-100-approval', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 100 }], decision: Decision.APPROVAL_REQUIRED, reason: 'Refunds above EUR 100 need owner approval.' },
  { id: 'refund-up-to-100-allow', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>=', value: 0 }, { field: 'amountEur', operator: '<=', value: 100 }], decision: Decision.ALLOW, reason: 'Refunds up to EUR 100 are pre-authorised.' },
  { id: 'external-email-approval', agentIds: ['*'], tools: ['email.send'], decision: Decision.APPROVAL_REQUIRED, reason: 'External email needs the accountable owner to approve this exact request.' },
  { id: 'safe-read-and-model', agentIds: ['*'], tools: ['crm.lookup', 'llm.generate'], decision: Decision.ALLOW, reason: 'This declared read or model action is pre-authorised.' }
]);

const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/connections.js': ['connections.js', 'text/javascript; charset=utf-8'],
  '/offboarding.js': ['offboarding.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/assets/maiam-sentinel.png': ['assets/maiam-sentinel.png', 'image/png']
};

function withOffboardingSteps(task) {
  if (!task) return task;
  if (Array.isArray(task.steps) && task.steps.length) return task;
  return { ...task, steps: initialOffboardingSteps() };
}

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function send(response, status, payload, headers = {}) {
  response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new HttpError(415, 'Requests must be application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Body must be a JSON object.');
  }
}

function parseAction(body) {
  const { tool, args = {} } = body;
  if (typeof tool !== 'string' || !/^[a-z][a-z0-9_.]{1,63}$/.test(tool)) throw new HttpError(400, 'tool must be a tool identifier.');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new HttpError(400, 'args must be an object.');
  return { tool, args };
}

const safeEqual = (a, b) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function slackPreviewRef({ snapshot, error, disconnected, revision }, syncing, now = Date.now()) {
  if (!snapshot || error || disconnected || syncing) return null;
  const age = now - Date.parse(snapshot.observedAt);
  if (!Number.isFinite(age) || age < 0 || age >= SLACK_PREVIEW_MAX_AGE) return null;
  // Bind to the contents of the selected read, including legacy snapshots stored without a revision ID.
  return digest({ snapshot, revision: revision ?? null });
}

const isEligibleWorkforceAccount = (account) => account?.status === 'active' &&
  account.accountType === 'member' && account.workspaceRole === 'member';

function checkOffboardingReadback(task, observation, syncing, ownerId) {
  const now = Date.now();
  const checked = { checkedBy: ownerId, checkedAt: new Date(now).toISOString() };
  const unavailable = (reason, evidence = {}) => ({ ...checked, ...evidence, status: 'unavailable', reason });
  if (syncing) return unavailable('sync_in_progress');
  if (observation?.disconnected) return unavailable('disconnected');
  if (observation?.error) {
    const reason = {
      SLACK_WORKSPACE_MISMATCH: 'wrong_workspace',
      SLACK_PAGINATION_LIMIT: 'incomplete_sync',
      SLACK_INVALID_RESPONSE: 'incomplete_sync'
    }[observation.error] ?? 'sync_failed';
    return unavailable(reason, { syncError: observation.error, syncStartedAt: observation.lastAttempt });
  }
  const snapshot = observation?.snapshot;
  if (!snapshot) return unavailable('no_sync');
  if (snapshot.connection !== task.connection || snapshot.workspace?.id !== task.workspace.id) {
    return unavailable('wrong_workspace');
  }
  const observed = { observedAt: snapshot.observedAt, syncStartedAt: observation.lastAttempt };
  const readRef = slackPreviewRef(observation, false, now);
  if (!readRef) return unavailable('stale_sync', observed);
  const openedAt = Date.parse(task.openedAt);
  const startedAt = Date.parse(observation.lastAttempt);
  if (!Number.isFinite(openedAt) || !Number.isFinite(startedAt) || startedAt <= openedAt ||
      Date.parse(snapshot.observedAt) < startedAt || readRef === task.readRef) {
    return unavailable('sync_before_task', observed);
  }
  const evidence = { ...observed, readRef };
  if (!Array.isArray(snapshot.accounts)) return unavailable('incomplete_sync', evidence);
  const accounts = snapshot.accounts.filter((account) => account?.id === task.accountId);
  if (!accounts.length) return unavailable('account_missing', evidence);
  const [account] = accounts;
  if (accounts.length !== 1 || account.connection !== task.connection) return unavailable('incomplete_sync', evidence);
  const accountEvidence = { ...evidence, accountStatus: account.status };
  if (account.status === 'deleted' && account.deactivated === true) {
    return { ...checked, ...accountEvidence, status: 'provider_verified', deactivated: true };
  }
  if (account.status === 'active') return { ...checked, ...accountEvidence, status: 'still_active' };
  return unavailable('account_state_unconfirmed', accountEvidence);
}

function offboardingTaskScope(scope) {
  const { connection, accountId } = scope;
  if (Object.keys(scope).length !== 2 || typeof connection !== 'string' ||
      !/^slack:\S{1,200}$/.test(connection) || typeof accountId !== 'string' || !/^\S{1,200}$/.test(accountId)) {
    throw new HttpError(400, 'Select an offboarding task.');
  }
  return { connection, accountId };
}

// The same value for the same connection and account, so a retried open maps to one audit trail.
const offboardingCorrelationId = ({ connection, accountId }) => digest({ kind: 'offboarding_task', connection, accountId });

const taskOpenedEvidence = ({ correlationId, openedBy, assigneeId, openedAt, readRef }) =>
  ({ correlationId, openedBy, assigneeId, openedAt, readRef });

function ownerConfirmationEvidence({ confirmedBy, confirmedAt }) {
  return { confirmedBy, confirmedAt };
}

function providerReadbackEvidence({ status, reason, checkedBy, checkedAt, observedAt, syncStartedAt, readRef, accountStatus, deactivated }) {
  return { status, reason, checkedBy, checkedAt, observedAt, syncStartedAt, readRef, accountStatus, deactivated };
}

function offboardingStepEvidence(entry) {
  return {
    id: entry.id, status: entry.status, reason: entry.reason ?? null,
    checkedAt: entry.checkedAt ?? null, manual: Boolean(entry.manual)
  };
}

function offboardingEvidenceReport({ task, link, events }, source, maiamWorkspaceId) {
  const normalized = withOffboardingSteps(task);
  const { connection, accountId, readback, ownerAttestation, status, steps } = normalized;
  const unresolved = status !== 'provider_verified';
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    source,
    scope: { ...(maiamWorkspaceId ? { maiamWorkspaceId } : {}), provider: 'slack', connection, workspaceId: task.workspace.id, accountId,
      outcomeScope: 'account_at_recorded_observation_time' },
    identityDecision: {
      outcome: 'confirmed', linkRef: task.linkRef, matchingEvidence: link.evidence, mappingVersion: link.mappingVersion,
      reviewerId: link.reviewerId, reviewedAt: link.reviewedAt, observedAt: link.observedAt, readRef: link.readRef
    },
    task: {
      operation: 'manual_account_removal', openedBy: task.openedBy, assigneeId: task.assigneeId, openedAt: task.openedAt,
      departure: { employmentStatus: 'leaver', endDate: task.departure.endDate },
      originalObservation: { status: 'active', observedAt: task.observedAt, readRef: task.readRef },
      board: boardBucket(normalized),
      steps: (steps ?? []).map(offboardingStepEvidence)
    },
    ownerConfirmation: ownerAttestation ? ownerConfirmationEvidence(ownerAttestation) : null,
    latestProviderReadback: readback ? providerReadbackEvidence(readback) : null,
    resolution: { status, unresolved, reason: unresolved ? readback?.reason ?? status : null },
    events: events.flatMap((event) => {
      if (event.type === 'task_opened') return [{ type: event.type, ...taskOpenedEvidence(event) }];
      if (event.type === 'owner_attested') return [{ type: event.type, ...ownerConfirmationEvidence(event) }];
      if (event.type === 'provider_readback') return [{ type: event.type, ...providerReadbackEvidence(event) }];
      if (event.type === 'step_retried' || event.type === 'step_manual') {
        return [{
          type: event.type, stepId: event.stepId, actorId: event.actorId, at: event.at,
          reason: event.reason ?? null, previousStatus: event.previousStatus ?? null
        }];
      }
      return [];
    })
  };
}

function cookie(request, name) {
  return request.headers.cookie?.split(';').map((part) => part.trim().split('='))
    .find(([key]) => key === name)?.[1];
}

export function createMaiamServer({
  databasePath = null,
  demoSnapshot = null,
  simulateDemoRemoval,
  onSeed,
  ownerToken = process.env.MAIAM_OWNER_TOKEN ?? randomBytes(18).toString('base64url'),
  persistence,
  workforceWorkspace = null,
  seed = true,
  slackReader = readSlackMembers,
  slackToken = process.env.MAIAM_SLACK_TOKEN,
  slackSyncIntervalMs = 0
} = {}) {
  if (workforceWorkspace !== null && (typeof ownerToken !== 'string' || !ownerToken.trim())) {
    throw new Error('A nonempty local owner sign-in token is required.');
  }
  if (demoSnapshot && (persistence || databasePath || workforceWorkspace !== null || slackReader === readSlackMembers ||
      process.env.OPENAI_API_KEY || process.env.MOLLIE_TEST_API_KEY)) {
    throw new Error('Preview mode requires in-memory data and simulated integrations.');
  }
  if (demoSnapshot) {
    persistence = new SqlitePersistence(':memory:');
    persistence.saveSlackObservation({ snapshot: demoSnapshot, lastAttempt: demoSnapshot.observedAt, error: null }, null);
  }
  const ownsCoreStore = persistence === undefined && Boolean(databasePath);
  if (ownsCoreStore) persistence = new SqlitePersistence(databasePath);
  const workforceWorkspaceId = workforceWorkspace?.id ?? null;
  let workforceStore = persistence;
  if (workforceWorkspace !== null) {
    try {
      const workforceDatabasePath = workforceWorkspace?.databasePath;
      if (!workforceWorkspaceId || !workforceDatabasePath) throw new Error('Set both the local workforce workspace ID and its database path.');
      workforceStore = new SqlitePersistence(workforceDatabasePath, { workforceWorkspaceId });
    } catch (error) {
      if (ownsCoreStore) persistence.close();
      throw error;
    }
  }
  const agents = new AgentRegistry({ agents: persistence?.loadAgents() ?? [], keyHashes: persistence?.loadKeyHashes() ?? [], persistence });
  const ledger = new AuditLedger({ events: persistence?.loadLedger() ?? [], persistence });
  const decisions = new Map((persistence?.loadDecisions(MAX_DECISIONS) ?? []).map((record) => [record.decision.decisionId, record]));
  const rateCard = createRateCard({
    inputMicrosPerToken: Number(process.env.MAIAM_RATE_INPUT_MICROS ?? 2),
    outputMicrosPerToken: Number(process.env.MAIAM_RATE_OUTPUT_MICROS ?? 8),
    version: process.env.MAIAM_RATE_CARD_VERSION ?? 'demo-2026-11-28 (USD, per token)'
  });
  const budget = createUsageBudget({
    agentLimitsMicros: {},
    initialState: persistence?.loadBudgetState(),
    onChange: (state) => persistence?.saveBudgetState(state),
    rateCard,
    workspaceLimitMicros: PLANS.free.workspaceUsd * 1_000_000
  });
  const billing = { plan: 'free', payments: new Map() }; // paymentId -> { status, granted }
  const emptySlackObservation = { snapshot: null, lastAttempt: null, error: null };
  let slackObservation = workforceStore?.loadSlackObservation() ?? emptySlackObservation;
  let slackSyncing = false;
  const workforceProposalKey = randomBytes(32);
  const signWorkforceProposal = (encoded) => createHmac('sha256', workforceProposalKey).update(encoded).digest('base64url');
  const currentSlackObservation = () => workforceStore ? workforceStore.loadSlackObservation() ?? emptySlackObservation : slackObservation;
  const issueWorkforceProposal = (purpose, claims) => {
    const encoded = Buffer.from(JSON.stringify({ ...claims, purpose, expiresAt: Date.now() + WORKFORCE_PROPOSAL_TTL })).toString('base64url');
    return `${encoded}.${signWorkforceProposal(encoded)}`;
  };

  function proposeOffboardingTask(link, claims, departure, personName) {
    if (!departure || link.personId !== claims.personId || link.mappingVersion !== claims.mappingVersion) return null;
    const sameIdentity = link.identityMailRef ? link.identityMailRef === claims.identityMailRef : link.rosterFingerprint === claims.rosterFingerprint;
    if (!sameIdentity || workforceStore.getOffboardingTask(link.connection, link.accountId)) return null;
    return issueWorkforceProposal('offboarding', {
      ...claims, linkRef: digest(link), departure, personName
    });
  }

  function addWorkforceProposals(result, input, snapshot) {
    if (!workforceStore || !snapshot) return;
    const saved = new Map(workforceStore.loadWorkforceLinks(snapshot.connection).map((link) => [link.accountId, link]));
    const observed = new Map(snapshot.accounts.map((account) => [account.id, account]));
    const rosterById = new Map(result.people.map((person) => [person.id, person]));
    const mapping = { dateFormat: input.dateFormat ?? 'iso', departmentAliases: input.departmentAliases ?? {}, hrFields: input.hrFields ?? {} };
    const mappingVersion = digest({ rules: 'workforce-preview-v1', mapping });
    const rosterFingerprint = digest(input.people);
    for (const account of result.accounts) {
      if (account.source !== 'slack') continue;
      const existing = saved.get(account.id);
      if (existing) account.savedLink = existing;
      if (account.status !== 'suggested' || !isEligibleWorkforceAccount(observed.get(account.id))) continue;
      const person = account.candidates[0];
      const rosterEmail = rosterById.get(person.id).email;
      const claims = {
        connection: snapshot.connection, accountId: account.id, personId: person.id,
        evidence: account.evidence, mappingVersion, rosterFingerprint, readRef: input.slackPreviewRef,
        identityMailRef: rosterEmail ? digest({ rosterEmail, accountEmail: account.email }) : null
      };
      if (existing) account.offboardingProposal = proposeOffboardingTask(existing, claims, account.departure, person.name);
      else account.linkProposal = issueWorkforceProposal('link', { ...claims, departure: account.departure, personName: person.name });
    }
  }

  function readWorkforceProposal(proposal, purpose) {
    const parts = typeof proposal === 'string' && proposal.length <= 4_096 ? proposal.split('.') : [];
    if (parts.length !== 2 || !/^[A-Za-z0-9_-]{43}$/.test(parts[1]) ||
        !safeEqual(parts[1], signWorkforceProposal(parts[0]))) {
      throw new HttpError(409, 'This proposal is invalid. Run the identity preview again.');
    }
    const { expiresAt, purpose: signedPurpose, ...claims } = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (purpose !== signedPurpose || Date.now() >= expiresAt) throw new HttpError(409, 'This proposal is invalid or expired. Run the identity preview again.');
    return claims;
  }

  function requireProposalObservation(claims) {
    const observation = currentSlackObservation();
    const snapshot = observation.snapshot;
    if (slackPreviewRef(observation, slackSyncing) !== claims.readRef || snapshot?.connection !== claims.connection ||
        !isEligibleWorkforceAccount(snapshot.accounts.find(({ id }) => id === claims.accountId))) {
      throw new HttpError(409, 'The Slack read changed or became unavailable. Sync and run the identity preview again.');
    }
    return observation;
  }
  let syncTimer = null;
  let nextAutoSyncAt = null;
  const slackState = (syncing = slackSyncing) => ({
    ...slackObservation, configured: Boolean(slackToken), syncing,
    demoRemovalAvailable: Boolean(demoSnapshot && simulateDemoRemoval),
    autoSyncMs: syncTimer ? slackSyncIntervalMs : 0,
    nextAutoSyncAt: syncTimer && !slackObservation.disconnected && nextAutoSyncAt ? new Date(nextAutoSyncAt).toISOString() : null,
    previewRef: slackPreviewRef(slackObservation, syncing)
  });
  const saveSlackState = (next, previous) => {
    if (workforceStore && !workforceStore.saveSlackObservation(next, previous)) {
      slackObservation = workforceStore.loadSlackObservation() ?? emptySlackObservation;
      return false;
    }
    slackObservation = next;
    return true;
  };

  // One read of Slack, used by the owner's Sync button and by the optional timer.
  async function runSlackSync(reconnect, workspaceId) {
    if (slackSyncing) throw new HttpError(409, 'A Slack sync is already running.');
    const lastAttempt = new Date().toISOString();
    const persisted = workforceStore ? workforceStore.loadSlackObservation() : slackObservation;
    slackObservation = persisted ?? emptySlackObservation;
    const previous = slackObservation;
    if (Boolean(previous.disconnected) !== reconnect) {
      throw new HttpError(409, reconnect ? 'Disconnect the current workspace first.' : 'Reconnect the Slack workspace before syncing.');
    }
    slackSyncing = true;
    try {
      let next;
      try {
        const snapshot = await slackReader({ token: slackToken, expectedWorkspaceId: workspaceId ?? previous.snapshot?.workspace.id });
        next = { ...previous, snapshot, revision: randomUUID(), lastAttempt, error: null, disconnected: false };
      } catch (error) {
        const code = error instanceof SlackReadError ? error.code : 'SLACK_SYNC_FAILED';
        next = { ...previous, lastAttempt, error: code };
      }
      if (!saveSlackState(next, persisted)) {
        return [409, { error: 'Connection state changed during the sync. Check the latest observation and try again.' }];
      }
      return [next.error ? 502 : 200, slackState(false)];
    } finally {
      slackSyncing = false;
    }
  }

  // Optional background refresh. It only re-reads a workspace an owner already connected by hand, so the
  // timer can never bind MAIAM to a new workspace. A failed or busy tick is simply retried on the next one.
  if (slackSyncIntervalMs > 0 && slackToken) {
    nextAutoSyncAt = Date.now() + slackSyncIntervalMs;
    syncTimer = setInterval(async () => {
      nextAutoSyncAt = Date.now() + slackSyncIntervalMs;
      if (slackSyncing || !currentSlackObservation().snapshot) return;
      try { await runSlackSync(false); } catch { /* disconnected or busy */ }
    }, slackSyncIntervalMs);
    syncTimer.unref();
  }
  // ponytail: single local owner session stands in for real SSO; it is only issued to a page served by this process.
  const ownerSession = randomBytes(32).toString('base64url');
  const sessionCookieName = demoSnapshot ? 'maiam_demo_session' :
    workforceWorkspaceId ? `maiam_workforce_${workforceWorkspaceId}_session` : 'maiam_session';
  const ownerCookie = `${sessionCookieName}=${ownerSession}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`;
  const loginToken = ownerToken; // printed to the server console only; agents never see it
  const persistedPolicy = persistence?.loadPolicyState();
  let policyRules = persistedPolicy ? normalizePolicyRules(persistedPolicy.rules) : DEFAULT_POLICY_RULES;
  let policyRevision = persistedPolicy?.revision ?? 1;
  if (!Number.isSafeInteger(policyRevision) || policyRevision < 1) throw new Error('Persisted policy revision is invalid.');
  const currentPolicyVersion = () => `policy-${policyRevision}`;

  const audit = (type, { actor = 'maiam', agentId = null, correlationId = randomUUID(), payload = {} } = {}) => {
    // Framework is owner-set metadata. Resolve it from the registered identity, never from an action request.
    const framework = agentId ? agents.get(agentId)?.framework ?? null : null;
    return ledger.append({
      actor,
      agentId,
      correlationId,
      payload: agentId ? { ...payload, framework } : payload,
      policyVersion: currentPolicyVersion(),
      type
    });
  };

  function policy() {
    return { rules: policyRules, version: currentPolicyVersion() };
  }

  function replacePolicy(owner, body) {
    const nextRules = normalizePolicyRules(body.rules);
    const previousVersion = currentPolicyVersion();
    const nextRevision = policyRevision + 1;
    persistence?.savePolicyState({ revision: nextRevision, rules: nextRules });
    policyRules = nextRules;
    policyRevision = nextRevision;
    const next = policy();
    audit('policy_rules_updated', {
      actor: owner,
      payload: { previousVersion, rules: next.rules, version: next.version }
    });
    return next;
  }

  function registerAgent({ agentId, displayName, framework = 'custom', tools, budgetUsd, parentId = null, ownerId = OWNER_ID }) {
    const agent = agents.register({ agentId, allowedTools: tools, displayName, framework, ownerId, parentId, model: llmMode(), provider: 'openai' });
    budget.setAgentLimit(agent.agentId, Math.round(budgetUsd * 1_000_000));
    const apiKey = agents.issueKey(agent.agentId);
    audit('agent_registered', { actor: OWNER_ID, agentId: agent.agentId, payload: { budgetUsd, displayName: agent.displayName, parentId, tools: agent.allowedTools } });
    return { agent, apiKey };
  }

  const seeded = seed && !agents.get('agent_support') ? registerAgent({
    agentId: 'agent_support', budgetUsd: 0.05, displayName: 'Support Cat', tools: ['crm.lookup', 'llm.generate', 'email.send', 'payments.refund']
  }) : null;
  if (seeded) onSeed?.(seeded);

  // What policy would do if this agent holds this tool. Computed server-side so the UI never re-implements policy.
  const outcomeOf = (agentId, tool) => evaluateAction({
    action: { agentId, args: {}, risk: riskOf(tool), tool },
    policyVersion: currentPolicyVersion(),
    rules: policyRules
  }).decision;

  function storeDecision(record) {
    persistence?.saveDecision(record);
    decisions.set(record.decision.decisionId, record);
    if (decisions.size > MAX_DECISIONS) {
      const oldestId = decisions.keys().next().value;
      persistence?.deleteDecision(oldestId);
      decisions.delete(oldestId);
    }
  }

  function requireAgent(request) {
    const key = request.headers.authorization?.replace(/^Bearer\s+/i, '');
    const agent = agents.authenticate(key);
    if (!agent) {
      audit('auth_failed', { actor: 'unknown', payload: { reason: 'Missing or invalid agent key.' } });
      throw new HttpError(401, 'Valid agent key required.');
    }
    return agent;
  }

  function requireOwner(request) {
    if (!safeEqual(cookie(request, sessionCookieName), ownerSession)) throw new HttpError(401, 'Owner session required.');
    return OWNER_ID;
  }

  function findDecision(id) {
    const record = decisions.get(id);
    if (!record) throw new HttpError(404, 'Decision not found.');
    return record;
  }

  function mcpReply(id, result) {
    return { id: id ?? null, jsonrpc: '2.0', result };
  }

  function mcpError(id, code, message) {
    return { error: { code, message }, id: id ?? null, jsonrpc: '2.0' };
  }

  async function handleMcp(agent, message) {
    if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return mcpError(message.id, -32600, 'Invalid JSON-RPC request.');
    }
    if (message.method === 'initialize') {
      return mcpReply(message.id, { capabilities: { tools: {} }, protocolVersion: '2024-11-05', serverInfo: { name: 'maiam-gateway', version: '0.2.0' } });
    }
    if (message.method === 'tools/list') {
      return mcpReply(message.id, {
        tools: agent.allowedTools.map((tool) => ({
          description: `Governed by MAIAM. Server-owned risk: ${riskOf(tool)}.`,
          inputSchema: { additionalProperties: true, properties: {}, type: 'object' },
          name: tool
        }))
      });
    }
    if (message.method !== 'tools/call') return mcpError(message.id, -32601, 'Method not found.');

    const action = { args: message.params?.arguments ?? {}, tool: message.params?.name };
    let proposed;
    try {
      proposed = proposeAction(agent, action);
    } catch (error) {
      return mcpError(message.id, -32602, error.message);
    }
    const decision = proposed.decision;
    if (decision.decision === Decision.BLOCK) {
      return mcpReply(message.id, { content: [{ text: decision.reason, type: 'text' }], isError: true, structuredContent: { decision } });
    }
    if (decision.decision === Decision.APPROVAL_REQUIRED) {
      return mcpReply(message.id, {
        content: [{ text: 'MAIAM is waiting for the accountable owner to approve this exact action.', type: 'text' }],
        structuredContent: { decision, executable: false }
      });
    }
    try {
      const executed = await executeAction(agent, decision.decisionId, action);
      return mcpReply(message.id, { content: [{ text: JSON.stringify(executed.result), type: 'text' }], structuredContent: { decisionId: decision.decisionId, result: executed.result } });
    } catch (error) {
      return mcpReply(message.id, { content: [{ text: error.message, type: 'text' }], isError: true });
    }
  }

  // --- Agent API: identity always comes from the key, risk always from the server catalogue ---

  function proposeAction(agent, body) {
    const { tool, args } = parseAction(body);
    const action = { agentId: agent.agentId, args, risk: riskOf(tool), tool };
    let decision;

    if (agent.status !== 'active') {
      decision = evaluateAction({ action, policyVersion: currentPolicyVersion(), rules: [{ id: 'agent-suspended', agentIds: ['*'], tools: ['*'], decision: Decision.BLOCK, reason: 'Agent is suspended by its owner.' }] });
    } else if (!agent.allowedTools.includes(tool)) {
      decision = evaluateAction({ action, policyVersion: currentPolicyVersion(), rules: [{ id: 'tool-not-declared', agentIds: ['*'], tools: ['*'], decision: Decision.BLOCK, reason: `Tool ${tool} is not declared for this agent.` }] });
    } else {
      decision = evaluateAction({ action, policyVersion: currentPolicyVersion(), rules: policyRules });
    }

    storeDecision({ action, createdAt: new Date().toISOString(), decision, execution: null });
    audit('policy_evaluated', {
      agentId: agent.agentId,
      correlationId: decision.decisionId,
      payload: { actionDigest: decision.actionDigest, decision: decision.decision, reason: decision.reason, risk: action.risk, ruleId: decision.ruleId, tool }
    });
    return { decision, executable: mayExecute({ action, decision, policyVersion: currentPolicyVersion() }) };
  }

  async function executeAction(agent, decisionId, body) {
    const record = findDecision(decisionId);
    if (record.action.agentId !== agent.agentId) throw new HttpError(404, 'Decision not found.');
    const { tool, args } = parseAction(body);
    const action = { agentId: agent.agentId, args, risk: riskOf(tool), tool };
    const correlationId = decisionId;

    const refuse = (reason) => {
      audit('execution_refused', { agentId: agent.agentId, correlationId, payload: { reason, submittedDigest: actionDigest(action), tool } });
      throw new HttpError(403, reason);
    };

    if (agent.status !== 'active') refuse('Agent is suspended by its owner.');
    if (!agent.allowedTools.includes(tool)) refuse('Tool is no longer declared for this agent. Access was revoked.');
    if (record.decision.status === 'consumed') refuse('This decision was already used. Each approval runs exactly once.');
    if (record.decision.actionDigest !== actionDigest(action)) refuse('Action differs from what was evaluated. Changed arguments need a new decision.');
    if (!mayExecute({ action, decision: record.decision, policyVersion: currentPolicyVersion() })) refuse(`Decision does not permit execution (${record.decision.decision}, ${record.decision.status}).`);

    record.decision = consumeDecision({ decision: record.decision });
    persistence?.saveDecision(record);
    audit('execution_started', { agentId: agent.agentId, correlationId, payload: { tool } });

    let result;
    try {
      result = tool === 'llm.generate' ? await runModel(agent, args, correlationId) : toolCatalog[tool].run(args);
    } catch (error) {
      audit('execution_failed', { agentId: agent.agentId, correlationId, payload: { error: error.message, tool } });
      throw error instanceof HttpError ? error : new HttpError(502, 'Tool execution failed.');
    }

    record.execution = { at: new Date().toISOString(), result };
    persistence?.saveDecision(record);
    audit('execution_succeeded', { agentId: agent.agentId, correlationId, payload: { tool } });
    return { decisionId, result };
  }

  async function runModel(agent, args, correlationId) {
    const prompt = String(args.prompt ?? '');
    const maxOutputTokens = Number(args.maxOutputTokens ?? 300);
    if (!prompt || !Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1) throw new HttpError(400, 'llm.generate needs prompt and a positive maxOutputTokens.');

    let reservation;
    try {
      // Conservative bound: never more input tokens than characters, plus framing overhead.
      reservation = budget.reserveUsage({ agentId: agent.agentId, maximumInputTokens: prompt.length + 64, maximumOutputTokens: maxOutputTokens });
    } catch (error) {
      if (!(error instanceof BudgetExceededError)) throw error;
      audit('budget_blocked', { agentId: agent.agentId, correlationId, payload: { maxOutputTokens, reason: error.message } });
      throw new HttpError(402, `${error.message} Nothing was sent to the model.`);
    }
    audit('usage_reserved', { agentId: agent.agentId, correlationId, payload: { reservedMicros: reservation.maiamReservedEstimate.amountMicros, rateCardVersion: rateCard.version } });

    let output;
    try {
      output = await generate({ maxOutputTokens, prompt });
    } catch (error) {
      budget.releaseReservation(reservation.id);
      throw error;
    }

    const usage = budget.reconcileUsage({ providerUsage: output.usage, reservationId: reservation.id });
    audit('usage_reconciled', {
      agentId: agent.agentId,
      correlationId,
      payload: { estimateMicros: usage.maiamEstimate.amountMicros, model: output.model, provider: output.provider, providerUsage: output.usage, rateCardVersion: rateCard.version, responseId: output.responseId ?? null }
    });
    return { model: output.model, provider: output.provider, text: output.text, usage };
  }

  // Sub-agents: a parent can only hand down a subset of its own tools and a slice of its own budget.
  function delegate(parent, body) {
    const tools = Array.isArray(body.tools) ? body.tools : [];
    const budgetUsd = Number(body.budgetUsd);
    const deny = (reason) => {
      audit('delegation_refused', { agentId: parent.agentId, payload: { budgetUsd, reason, requestedTools: tools } });
      throw new HttpError(403, reason);
    };
    if (parent.status !== 'active') deny('Suspended agents cannot delegate.');
    const escalation = tools.filter((tool) => !parent.allowedTools.includes(tool));
    const parentBudget = budget.snapshot(parent.agentId);
    const budgetMicros = Math.round(budgetUsd * 1_000_000);
    if (!tools.length) deny('A sub-agent needs at least one tool.');
    if (escalation.length) deny(`Privilege escalation refused: parent does not hold ${escalation.join(', ')}.`);
    if (!(budgetMicros > 0 && budgetMicros < parentBudget.availableMicros)) deny("Sub-agent budget must be carved from the parent's remaining budget.");

    budget.setAgentLimit(parent.agentId, parentBudget.limitMicros - budgetMicros);
    return registerAgent({
      agentId: `agent_sub_${randomBytes(3).toString('hex')}`,
      budgetUsd, displayName: String(body.displayName ?? 'Sub-agent').slice(0, 60), framework: parent.framework, ownerId: parent.ownerId, parentId: parent.agentId, tools
    });
  }

  const descendantsOf = (agentId) => agents.list().filter((a) => a.parentId === agentId)
    .flatMap((child) => [child.agentId, ...descendantsOf(child.agentId)]);

  function applyPlan(plan) {
    billing.plan = plan;
    budget.setWorkspaceLimit(Math.round(PLANS[plan].workspaceUsd * 1_000_000));
  }

  async function syncPayment(paymentId, source) {
    const known = billing.payments.get(paymentId);
    if (!known) {
      audit('payment_unknown', { payload: { paymentId: String(paymentId).slice(0, 40), source } });
      return null;
    }
    const payment = await fetchPayment(paymentId); // the provider is the source of truth, never the caller
    known.status = payment.status;
    audit('payment_status_verified', { correlationId: paymentId, payload: { mode: payment.mode, source, status: payment.status } });
    if (payment.status === 'paid' && payment.mode === 'test' && !known.granted) {
      known.granted = true;
      applyPlan('pro');
      audit('entitlement_granted', { correlationId: paymentId, payload: { plan: 'pro', workspaceUsd: PLANS.pro.workspaceUsd } });
    }
    return known;
  }

  function safeMollieState() {
    try {
      return mollieConfigured() ? 'test' : 'not_connected';
    } catch {
      return 'refused_live_key';
    }
  }

  // --- Owner console ---

  function review(owner, decisionId, approve) {
    const record = findDecision(decisionId);
    const agent = agents.get(record.action.agentId);
    if (agent.ownerId !== owner) throw new HttpError(403, 'Only the accountable owner can review this agent.');
    if (record.decision.policyVersion !== currentPolicyVersion()) {
      throw new HttpError(409, 'Policy changed. Evaluate the action again before reviewing it.');
    }
    try {
      record.decision = approve
        ? approveDecision({ action: record.action, approverId: owner, decision: record.decision })
        : rejectDecision({ decision: record.decision, reviewerId: owner });
    } catch (error) {
      if (error instanceof DecisionStateError) throw new HttpError(409, error.message);
      throw error;
    }
    persistence?.saveDecision(record);
    audit(approve ? 'approval_granted' : 'approval_rejected', {
      actor: owner, agentId: agent.agentId, correlationId: decisionId, payload: { actionDigest: record.decision.actionDigest, tool: record.action.tool }
    });
    return { decision: record.decision };
  }

  function state() {
    const now = Date.now();
    const microsToUsd = (micros) => micros / 1_000_000;
    return {
      agents: agents.list().map((agent) => {
        const b = budget.snapshot(agent.agentId);
        return {
          agentId: agent.agentId, parentId: agent.parentId, displayName: agent.displayName, framework: agent.framework, ownerId: agent.ownerId, status: agent.status,
          tools: agent.allowedTools.map((tool) => ({ outcome: outcomeOf(agent.agentId, tool), risk: riskOf(tool), tool })),
          budget: { limitUsd: microsToUsd(b.limitMicros), committedUsd: microsToUsd(b.committedMicros), reservedUsd: microsToUsd(b.reservedMicros) }
        };
      }),
      budget: (() => {
        const b = budget.snapshot();
        const reconciled = ledger.events().filter((event) => event.type === 'usage_reconciled');
        return {
          committedUsd: microsToUsd(b.committedMicros), limitUsd: microsToUsd(b.limitMicros), reservedUsd: microsToUsd(b.reservedMicros),
          providerReported: reconciled.reduce((sum, event) => ({
            inputTokens: sum.inputTokens + event.payload.providerUsage.inputTokens,
            outputTokens: sum.outputTokens + event.payload.providerUsage.outputTokens
          }), { inputTokens: 0, outputTokens: 0 }),
          rateCardVersion: rateCard.version
        };
      })(),
      decisions: [...decisions.values()].reverse().slice(0, 40).map(({ action, createdAt, decision, execution }) => ({
        ...decision, createdAt,
        agentId: action.agentId, args: action.args, executed: Boolean(execution), result: execution?.result ?? null, risk: action.risk, tool: action.tool,
        expired: decision.status === 'pending_approval' && Date.parse(decision.expiresAt) <= now
      })),
      ledger: { events: ledger.events().slice(-300).reverse(), length: ledger.events().length, verified: ledger.verify() },
      billing: { mollie: safeMollieState(), payments: [...billing.payments.entries()].map(([id, p]) => ({ id, ...p })), plan: billing.plan, plans: PLANS },
      llmMode: llmMode(),
      policy: policy(),
      policyVersion: currentPolicyVersion(),
      tools: Object.entries(toolCatalog).map(([tool, { label, risk }]) => ({ label, outcome: outcomeOf('catalogue', tool), risk, tool }))
    };
  }

  // --- Routing ---

  const routes = [
    ['POST', /^\/api\/v1\/actions$/, async (req) => [201, proposeAction(requireAgent(req), await readJson(req))]],
    ['GET', /^\/api\/v1\/actions\/([\w-]+)$/, async (req, [id]) => {
      const agent = requireAgent(req);
      const record = findDecision(id);
      if (record.action.agentId !== agent.agentId) throw new HttpError(404, 'Decision not found.');
      return [200, { decision: record.decision, executable: mayExecute({ ...record, policyVersion: currentPolicyVersion() }) }];
    }],
    ['POST', /^\/api\/v1\/actions\/([\w-]+)\/execute$/, async (req, [id]) => [200, await executeAction(requireAgent(req), id, await readJson(req))]],
    ['POST', /^\/api\/v1\/agents\/delegate$/, async (req) => {
      const { agent, apiKey } = delegate(requireAgent(req), await readJson(req));
      return [201, { agent, apiKey }];
    }],
    ['POST', /^\/api\/billing\/checkout$/, async (req) => {
      requireOwner(req);
      if (safeMollieState() !== 'test') throw new HttpError(503, 'Connect a Mollie test key (MOLLIE_TEST_API_KEY=test_...) to enable checkout.');
      const webhookBase = process.env.MOLLIE_WEBHOOK_BASE_URL;
      const payment = await createPayment({
        amountEur: PLANS.pro.priceEur,
        description: 'MAIAM Pro workspace (test mode)',
        metadata: { plan: 'pro' },
        redirectUrl: `http://localhost:${process.env.PORT ?? 3000}/?billing=return`,
        webhookUrl: webhookBase ? `${webhookBase.replace(/\/$/, '')}/api/billing/webhook` : undefined
      });
      billing.payments.set(payment.id, { granted: false, status: payment.status });
      audit('payment_created', { actor: OWNER_ID, correlationId: payment.id, payload: { amountEur: PLANS.pro.priceEur, mode: payment.mode, plan: 'pro' } });
      return [201, { checkoutUrl: payment.checkoutUrl }];
    }],
    ['POST', /^\/api\/billing\/sync$/, async (req) => {
      requireOwner(req);
      for (const [id, payment] of billing.payments) if (!payment.granted) await syncPayment(id, 'return_page');
      return [200, { plan: billing.plan }];
    }],
    ['GET', /^\/api\/policy$/, async (req) => {
      requireOwner(req);
      return [200, policy()];
    }],
    ['PUT', /^\/api\/policy\/rules$/, async (req) => {
      const owner = requireOwner(req);
      try {
        return [200, replacePolicy(owner, await readJson(req))];
      } catch (error) {
        if (error instanceof PolicyValidationError) throw new HttpError(400, error.message);
        throw error;
      }
    }],
    ['GET', /^\/api\/state$/, async (req) => { requireOwner(req); return [200, state()]; }],
    ['GET', /^\/api\/workforce\/slack$/, async (req) => {
      requireOwner(req);
      slackObservation = currentSlackObservation();
      return [200, slackState()];
    }],
    ['POST', /^\/api\/workforce\/slack\/demo-removal$/, async (req) => {
      if (!demoSnapshot || !simulateDemoRemoval) throw new HttpError(404, 'Sample workspace only.');
      requireOwner(req);
      await readJson(req);
      if (slackSyncing) throw new HttpError(409, 'Wait for the sample sync to finish.');
      simulateDemoRemoval();
      return [200, { ok: true }];
    }],
    ['POST', /^\/api\/workforce\/slack\/disconnect$/, async (req) => {
      requireOwner(req);
      if (slackSyncing) throw new HttpError(409, 'Wait for the current sync to finish.');
      const previous = workforceStore ? workforceStore.loadSlackObservation() : slackObservation;
      const snapshot = previous?.snapshot;
      if (!snapshot) throw new HttpError(409, 'There is no Slack workspace to disconnect.');
      const retired = {
        workspace: snapshot.workspace, observedAt: snapshot.observedAt, retiredAt: new Date().toISOString()
      };
      const next = { ...emptySlackObservation, disconnected: true, retired };
      if (workforceStore && !workforceStore.retireSlackObservation(next, previous)) {
        throw new HttpError(409, 'The Slack connection changed. Reload and try again.');
      }
      slackObservation = next;
      return [200, slackState()];
    }],
    ['POST', /^\/api\/workforce\/slack\/(sync|reconnect)$/, async (req, [operation]) => {
      requireOwner(req);
      if (!slackToken) throw new HttpError(503, 'Configure a Slack test token on the server before syncing.');
      const reconnect = operation === 'reconnect';
      let workspaceId;
      if (reconnect) {
        const body = await readJson(req);
        workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
        if (!workspaceId || workspaceId.length > 200 || /\s/.test(workspaceId)) {
          throw new HttpError(400, 'Enter the Slack workspace ID you intend to connect.');
        }
      }
      return runSlackSync(reconnect, workspaceId);
    }],
    ['POST', /^\/api\/workforce\/preview$/, async (req) => {
      requireOwner(req);
      const input = await readJson(req);
      let snapshot;
      if (Object.hasOwn(input, 'slackPreviewRef')) {
        if (typeof input.slackPreviewRef !== 'string' || !/^[a-f0-9]{64}$/.test(input.slackPreviewRef)) {
          throw new HttpError(400, 'Select a Slack read from Connections.');
        }
        const observation = currentSlackObservation();
        if (slackPreviewRef(observation, slackSyncing) !== input.slackPreviewRef) {
          throw new HttpError(409, 'This Slack read is unavailable, stale, or changed. Sync members and select the read again in Connections.');
        }
        snapshot = observation.snapshot;
      }
      try {
        const result = previewWorkforce(input, snapshot);
        addWorkforceProposals(result, input, snapshot);
        return [200, result];
      } catch (error) {
        if (error instanceof WorkforceInputError) throw new HttpError(400, error.message);
        throw error;
      }
    }],
    ['POST', /^\/api\/workforce\/links\/confirm$/, async (req) => {
      const reviewerId = requireOwner(req);
      if (!workforceStore) throw new HttpError(409, 'Start MAIAM with a database to save identity links.');
      const { proposal } = await readJson(req);
      const { departure, personName, ...claims } = readWorkforceProposal(proposal, 'link');
      const observation = requireProposalObservation(claims);
      const { snapshot } = observation;
      const link = workforceStore.saveWorkforceLink({
        ...claims, workspaceId: snapshot.workspace.id, observedAt: snapshot.observedAt,
        reviewerId, reviewedAt: new Date().toISOString()
      }, observation);
      if (!link) throw new HttpError(409, 'The Slack read changed. Run the identity preview again.');
      if (link.personId !== claims.personId) throw new HttpError(409, 'This account already has a link to another person.');
      return [200, { link, offboardingProposal: proposeOffboardingTask(link, claims, departure, personName) }];
    }],
    ['GET', /^\/api\/workforce\/tasks$/, async (req) => {
      requireOwner(req);
      const tasks = (workforceStore?.loadOffboardingTasks() ?? []).map(withOffboardingSteps);
      return [200, { tasks, board: boardCounts(tasks) }];
    }],
    ['GET', /^\/api\/workforce\/tasks\/evidence$/, async (req, _, searchParams) => {
      requireOwner(req);
      if (searchParams.size !== 2) throw new HttpError(400, 'Select an offboarding task.');
      const { connection, accountId } = offboardingTaskScope(Object.fromEntries(searchParams));
      const evidence = workforceStore?.loadOffboardingEvidence(connection, accountId);
      if (!evidence) throw new HttpError(404, 'Offboarding task not found.');
      if (!evidence.link || digest(evidence.link) !== evidence.task.linkRef) {
        throw new HttpError(409, 'The recorded identity link for this task is unavailable.');
      }
      return [200, offboardingEvidenceReport(evidence, demoSnapshot ? 'sample' : 'slack', workforceWorkspaceId), {
        'content-disposition': 'attachment; filename="maiam-offboarding-evidence.json"'
      }];
    }],
    ['POST', /^\/api\/workforce\/tasks$/, async (req) => {
      const ownerId = requireOwner(req);
      if (!workforceStore) throw new HttpError(409, 'Start MAIAM with a database to save offboarding tasks.');
      const { proposal } = await readJson(req);
      const { linkRef, ...claims } = readWorkforceProposal(proposal, 'offboarding');
      const observation = requireProposalObservation(claims);
      const link = workforceStore.loadWorkforceLinks(claims.connection).find(({ accountId }) => accountId === claims.accountId);
      if (!link || digest(link) !== linkRef) throw new HttpError(409, 'The saved identity link changed. Run the preview again.');
      const openedAt = new Date().toISOString();
      const opened = {
        ...claims, linkRef, workspace: observation.snapshot.workspace, observedAt: observation.snapshot.observedAt,
        status: 'awaiting_removal', openedBy: ownerId, assigneeId: ownerId, openedAt,
        steps: initialOffboardingSteps()
      };
      const openingEvent = { type: 'task_opened', correlationId: offboardingCorrelationId(opened), openedBy: ownerId,
        assigneeId: ownerId, openedAt: opened.openedAt, readRef: opened.readRef };
      const task = workforceStore.saveOffboardingTask(opened, observation, link, openingEvent);
      if (!task || task.linkRef !== linkRef) throw new HttpError(409, 'The read or link changed. Run the preview again.');
      return [200, { task: withOffboardingSteps(task) }];
    }],
    ['POST', /^\/api\/workforce\/tasks\/(readback|attest)$/, async (req, [operation]) => {
      const ownerId = requireOwner(req);
      const { connection, accountId } = offboardingTaskScope(await readJson(req));
      const previous = withOffboardingSteps(workforceStore?.getOffboardingTask(connection, accountId));
      if (!previous) throw new HttpError(404, 'Offboarding task not found.');
      let task, event, observation;
      if (operation === 'attest') {
        if (previous.ownerAttestation) return [200, { task: previous }];
        const ownerAttestation = { confirmedBy: ownerId, confirmedAt: new Date().toISOString() };
        const status = previous.status === 'awaiting_removal' ? 'awaiting_verification' : previous.status;
        task = {
          ...previous, status, ownerAttestation,
          steps: applyOffboardingAttest(previous.steps, ownerAttestation.confirmedAt)
        };
        event = { type: 'owner_attested', ...ownerAttestation };
      } else {
        observation = workforceStore.loadSlackObservation();
        const readback = checkOffboardingReadback(previous, observation, slackSyncing, ownerId);
        const status = readback.status === 'unavailable' ?
          (previous.status === 'awaiting_removal' ? 'awaiting_removal' : 'awaiting_verification') : readback.status;
        task = {
          ...previous, status, readback,
          steps: applyOffboardingReadback(previous.steps, readback)
        };
        event = { type: 'provider_readback', ...readback };
      }
      if (!workforceStore.saveOffboardingEvent(task, previous, event, observation)) {
        throw new HttpError(409, 'The task or Slack read changed. Check the task again.');
      }
      return [200, { task: withOffboardingSteps(task) }];
    }],
    ['POST', /^\/api\/workforce\/tasks\/step$/, async (req) => {
      const ownerId = requireOwner(req);
      const body = await readJson(req);
      const { connection, accountId } = offboardingTaskScope({
        connection: body.connection, accountId: body.accountId
      });
      const action = body.action;
      const stepId = body.stepId;
      if (action !== 'retry' && action !== 'manual') throw new HttpError(400, 'Choose retry or manual for the step.');
      if (typeof stepId !== 'string' || !stepId) throw new HttpError(400, 'Select an offboarding step.');
      const previous = withOffboardingSteps(workforceStore?.getOffboardingTask(connection, accountId));
      if (!previous) throw new HttpError(404, 'Offboarding task not found.');
      const at = new Date().toISOString();
      const currentStep = previous.steps.find((entry) => entry.id === stepId);
      if (!currentStep) throw new HttpError(400, 'Unknown offboarding step.');

      if (action === 'manual' && stepId === 'remove' && !previous.ownerAttestation) {
        const ownerAttestation = { confirmedBy: ownerId, confirmedAt: at };
        const status = previous.status === 'awaiting_removal' ? 'awaiting_verification' : previous.status;
        const task = {
          ...previous, status, ownerAttestation,
          steps: applyOffboardingAttest(previous.steps, at)
        };
        const event = {
          type: 'step_manual', stepId, actorId: ownerId, at, reason: 'Owner marked the removal done manually.',
          previousStatus: currentStep.status
        };
        if (!workforceStore.saveOffboardingEvent(task, previous, event)) {
          throw new HttpError(409, 'The task or Slack read changed. Check the task again.');
        }
        return [200, { task: withOffboardingSteps(task) }];
      }

      if (action === 'retry') {
        const prepared = applyOffboardingRetry(previous.steps, stepId, at);
        if (!prepared.ok) throw new HttpError(400, prepared.error);
        const observation = workforceStore.loadSlackObservation();
        const readback = checkOffboardingReadback(previous, observation, slackSyncing, ownerId);
        const status = readback.status === 'unavailable' ?
          (previous.status === 'awaiting_removal' ? 'awaiting_removal' : 'awaiting_verification') : readback.status;
        const task = {
          ...previous, status, readback,
          steps: applyOffboardingReadback(prepared.steps, readback)
        };
        const event = {
          type: 'step_retried', stepId, actorId: ownerId, at, reason: readback.reason ?? readback.status,
          previousStatus: currentStep.status, ...providerReadbackEvidence(readback)
        };
        if (!workforceStore.saveOffboardingEvent(task, previous, event, observation)) {
          throw new HttpError(409, 'The task or Slack read changed. Check the task again.');
        }
        return [200, { task: withOffboardingSteps(task) }];
      }

      const prepared = applyOffboardingManual(previous.steps, stepId, at);
      if (!prepared.ok) throw new HttpError(400, prepared.error);
      // Manual never promotes to provider_verified — only a fresh Slack read can.
      const task = { ...previous, steps: prepared.steps };
      const event = {
        type: 'step_manual', stepId, actorId: ownerId, at,
        reason: prepared.steps.find((entry) => entry.id === stepId)?.reason ?? null,
        previousStatus: currentStep.status
      };
      if (!workforceStore.saveOffboardingEvent(task, previous, event)) {
        throw new HttpError(409, 'The task or Slack read changed. Check the task again.');
      }
      return [200, { task: withOffboardingSteps(task) }];
    }],
    ['GET', /^\/api\/audit\/export$/, async (req) => {
      requireOwner(req);
      return [200, { exportedAt: new Date().toISOString(), policyVersion: currentPolicyVersion(), verified: ledger.verify(), events: ledger.events() }, { 'content-disposition': 'attachment; filename="maiam-ledger.json"' }];
    }],
    ['POST', /^\/api\/agents$/, async (req) => {
      requireOwner(req);
      const body = await readJson(req);
      const tools = Array.isArray(body.tools) ? body.tools.filter((tool) => toolCatalog[tool]) : [];
      const budgetUsd = Number(body.budgetUsd);
      if (!tools.length) throw new HttpError(400, 'Declare at least one known tool.');
      if (!(budgetUsd > 0 && budgetUsd <= 100)) throw new HttpError(400, 'budgetUsd must be between 0 and 100.');
      try {
        const { agent, apiKey } = registerAgent({ agentId: body.agentId, budgetUsd, displayName: body.displayName, framework: body.framework, tools });
        return [201, { agent, apiKey }];
      } catch (error) {
        throw new HttpError(400, error.message);
      }
    }],
    ['POST', /^\/api\/agents\/([\w-]+)\/tools$/, async (req, [id]) => {
      const owner = requireOwner(req);
      const { tool, enabled } = await readJson(req);
      const agent = agents.get(id);
      if (!agent) throw new HttpError(404, 'Unknown agent.');
      if (!toolCatalog[tool]) throw new HttpError(400, 'Unknown tool.');
      if (typeof enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false.');
      if (enabled) {
        const parent = agent.parentId ? agents.get(agent.parentId) : null;
        if (parent && !parent.allowedTools.includes(tool)) throw new HttpError(403, 'Privilege escalation refused: the parent agent does not hold this tool.');
        if (!agent.allowedTools.includes(tool)) {
          agents.setTool(id, tool, true);
          audit('tool_granted', { actor: owner, agentId: id, payload: { tool } });
        }
        return [200, { agent: agents.get(id) }];
      }
      // Revoking cascades so a sub-agent can never hold more than its parent.
      const affected = [id, ...descendantsOf(id)].filter((agentId) => agents.get(agentId).allowedTools.includes(tool));
      affected.forEach((agentId) => agents.setTool(agentId, tool, false));
      if (affected.length) audit('tool_revoked', { actor: owner, agentId: id, payload: { cascade: affected.filter((agentId) => agentId !== id), tool } });
      return [200, { agent: agents.get(id) }];
    }],
    ['POST', /^\/api\/agents\/([\w-]+)\/(suspend|resume)$/, async (req, [id, verb]) => {
      const owner = requireOwner(req);
      if (!agents.get(id)) throw new HttpError(404, 'Unknown agent.');
      const agent = verb === 'suspend' ? agents.suspend(id) : agents.resume(id);
      const cascade = verb === 'suspend' ? descendantsOf(id) : [];
      cascade.forEach((childId) => agents.suspend(childId)); // killing a parent kills every sub-agent it spawned
      audit(verb === 'suspend' ? 'agent_suspended' : 'agent_resumed', { actor: owner, agentId: id, payload: { cascade } });
      return [200, { agent }];
    }],
    ['POST', /^\/api\/decisions\/([\w-]+)\/(approve|reject)$/, async (req, [id, verb]) => [200, review(requireOwner(req), id, verb === 'approve')]]
  ];

  const server = createServer(async (request, response) => {
    try {
      // DNS-rebinding guard: only answer to loopback host names.
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(request.headers.host ?? '')) {
        throw new HttpError(421, 'Unexpected host.');
      }
      // A1: a page on another local port shares our "site", so SameSite cookies do not stop it from posting here.
      // Browsers always send Origin on cross-origin writes; refuse any write that does not come from this server's own origin.
      // Scripts and tools that send no Origin (agents, curl, Mollie's webhook) are unaffected.
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const { origin, 'sec-fetch-site': fetchSite } = request.headers;
        if ((origin !== undefined && origin !== `http://${request.headers.host}`) ||
            (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
          throw new HttpError(403, 'Requests from another page are not allowed.');
        }
      }
      const { pathname, searchParams } = new URL(request.url, 'http://localhost');

      // ponytail: token-in-link login for the local demo; replace with SSO for multi-user.
      if (request.method === 'GET' && pathname === '/login') {
        if (!safeEqual(searchParams.get('token') ?? '', loginToken)) throw new HttpError(401, 'Invalid owner token. Use the link printed by the server.');
        response.writeHead(303, { location: '/', 'set-cookie': ownerCookie });
        response.end();
        return;
      }
      const staticFile = request.method === 'GET' && staticFiles[pathname];

      if (staticFile) {
        const headers = {
          'cache-control': 'no-cache',
          'content-security-policy': "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
          'content-type': staticFile[1],
          'x-content-type-options': 'nosniff'
        };
        if (demoSnapshot && pathname === '/' && request.socket.remoteAddress === '127.0.0.1') {
          headers['set-cookie'] = ownerCookie;
          headers['cache-control'] = 'no-store';
        }
        response.writeHead(200, headers);
        response.end(await readFile(join(root, 'public', staticFile[0])));
        return;
      }

      if (request.method === 'POST' && pathname === '/api/billing/webhook') {
        let raw = '';
        for await (const chunk of request) {
          raw += chunk;
          if (raw.length > 4096) throw new HttpError(413, 'Request body too large.');
        }
        const id = new URLSearchParams(raw).get('id');
        if (id && safeMollieState() === 'test') await syncPayment(id, 'webhook');
        send(response, 200, { ok: true }); // the body is only a hint; status comes from fetchPayment
        return;
      }

      if (request.method === 'POST' && pathname === '/mcp') {
        const agent = requireAgent(request);
        send(response, 200, await handleMcp(agent, await readJson(request)));
        return;
      }

      for (const [method, pattern, handler] of routes) {
        const match = request.method === method && pathname.match(pattern);
        if (match) {
          const [status, payload, headers] = await handler(request, match.slice(1), searchParams);
          send(response, status, payload, headers);
          return;
        }
      }
      send(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof HttpError) {
        send(response, error.status, { error: error.message, ...error.extra });
      } else if (isStoreBusyError(error)) {
        // Another process still held the database lock after the short wait. Nothing was written, so a retry is safe.
        send(response, 503, { error: 'The data store is busy. Try again.' }, { 'retry-after': '1' });
      } else {
        console.error(error);
        send(response, 500, { error: 'Internal error.' });
      }
    }
  });
  server.on('close', () => {
    clearInterval(syncTimer);
    if (workforceStore !== persistence) workforceStore?.close();
    persistence?.close();
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const ownerToken = process.env.MAIAM_OWNER_TOKEN ?? randomBytes(18).toString('base64url');
  const localWorkspaceId = process.env.MAIAM_WORKFORCE_WORKSPACE_ID;
  const localWorkforcePath = process.env.MAIAM_WORKFORCE_DB_PATH;
  const workforceWorkspace = localWorkspaceId !== undefined || localWorkforcePath !== undefined ?
    { id: localWorkspaceId, databasePath: localWorkforcePath } : null;
  // Optional background Slack refresh, in minutes. Off unless set. At least 5, to stay well inside Slack's rate limits.
  const syncMinutes = process.env.MAIAM_SLACK_SYNC_MINUTES;
  const slackSyncIntervalMs = syncMinutes ? Number(syncMinutes) * 60_000 : 0;
  if (!Number.isFinite(slackSyncIntervalMs) || (slackSyncIntervalMs !== 0 && slackSyncIntervalMs < 5 * 60_000)) {
    throw new Error('MAIAM_SLACK_SYNC_MINUTES must be a number of at least 5.');
  }
  const server = createMaiamServer({
    slackSyncIntervalMs,
    databasePath: workforceWorkspace ? null : (process.env.MAIAM_DB_PATH || join(root, '.maiam', 'maiam.sqlite')),
    workforceWorkspace,
    ownerToken,
    seed: !workforceWorkspace,
    onSeed: workforceWorkspace ? undefined : async ({ agent, apiKey }) => {
      // Dev convenience: the demo agent script reads its key from here. Gitignored.
      const file = join(root, '.maiam', 'dev-agent.json');
      await mkdir(join(root, '.maiam'), { mode: 0o700, recursive: true });
      await rm(file, { force: true }); // so the owner-only mode applies on every write
      await writeFile(file, JSON.stringify({ agentId: agent.agentId, apiKey }, null, 2), { mode: 0o600 });
    }
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`MAIAM control plane (LLM: ${llmMode()})`);
    console.log(`Owner sign-in → http://localhost:${port}/login?token=${ownerToken}`);
  });
}
