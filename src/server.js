import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { AgentRegistry } from './agent-registry.js';
import { AuditLedger } from './audit-ledger.js';
import { SqlitePersistence } from './persistence.js';
import { defaultModelConfiguration, generate, llmMode, normalizeModelConfiguration } from './llm.js';
import { createPayment, fetchPayment, mollieConfigured } from './mollie.js';
import {
  Decision, DecisionStateError, PolicyValidationError, actionDigest, approveDecision, consumeDecision, evaluateAction, mayExecute, normalizePolicyRules, rejectDecision
} from './policy-engine.js';
import { riskOf, ToolContractError, toolCatalog, validateToolArguments } from './tools.js';
import { BudgetExceededError, createRateCard, createUsageBudget } from './usage-budget.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_ID = 'workspace_owner';
const MAX_BODY_BYTES = 64 * 1024;
const MAX_DECISIONS = 500;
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
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/assets/maiam-sentinel.png': ['assets/maiam-sentinel.png', 'image/png']
};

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

function cookie(request, name) {
  return request.headers.cookie?.split(';').map((part) => part.trim().split('='))
    .find(([key]) => key === name)?.[1];
}

export function createMaiamServer({
  agentModelConfigurations = {},
  databasePath = null,
  onSeed,
  ownerToken = process.env.MAIAM_OWNER_TOKEN ?? randomBytes(18).toString('base64url'),
  persistence = databasePath ? new SqlitePersistence(databasePath) : null,
  seed = true
} = {}) {
  if (!agentModelConfigurations || typeof agentModelConfigurations !== 'object' || Array.isArray(agentModelConfigurations)) {
    throw new Error('agentModelConfigurations must be a server-owned configuration object.');
  }
  // Configuration enters MAIAM at process start, never in an agent action or
  // registration HTTP body. The resolved values are then stored with the agent.
  const configuredAgentModels = new Map(Object.entries(agentModelConfigurations)
    .map(([agentId, configuration]) => [agentId, normalizeModelConfiguration(configuration)]));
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
  // ponytail: single local owner session stands in for real SSO; it is only issued to a page served by this process.
  const ownerSession = randomBytes(32).toString('base64url');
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

  function modelConfigurationFor(agentId, parentId) {
    const parent = parentId ? agents.get(parentId) : null;
    if (parent) return normalizeModelConfiguration({ model: parent.model, provider: parent.provider });
    return configuredAgentModels.get(agentId) ?? defaultModelConfiguration();
  }

  function registerAgent({ agentId, displayName, framework = 'custom', tools, budgetUsd, parentId = null, ownerId = OWNER_ID }) {
    const modelConfiguration = modelConfigurationFor(agentId, parentId);
    const agent = agents.register({
      agentId,
      allowedTools: tools,
      displayName,
      framework,
      model: modelConfiguration.model,
      ownerId,
      parentId,
      provider: modelConfiguration.provider
    });
    budget.setAgentLimit(agent.agentId, Math.round(budgetUsd * 1_000_000));
    const apiKey = agents.issueKey(agent.agentId);
    audit('agent_registered', {
      actor: OWNER_ID,
      agentId: agent.agentId,
      payload: { budgetUsd, displayName: agent.displayName, model: agent.model, parentId, provider: agent.provider, tools: agent.allowedTools }
    });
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
    if (!safeEqual(cookie(request, 'maiam_session'), ownerSession)) throw new HttpError(401, 'Owner session required.');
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
          inputSchema: {
            additionalProperties: false,
            properties: Object.fromEntries(Object.entries(toolCatalog[tool]?.arguments ?? {}).map(([name, rule]) => [name, {
              maximum: rule.maximum,
              minimum: rule.minimum,
              type: rule.type
            }])),
            type: 'object'
          },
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

    try {
      validateToolArguments(tool, args);
    } catch (error) {
      if (!(error instanceof ToolContractError)) throw error;
      audit('action_rejected', { agentId: agent.agentId, payload: { reason: error.message, tool } });
      throw new HttpError(400, 'Action arguments do not satisfy the server-owned tool contract.');
    }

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

    try {
      validateToolArguments(tool, args);
    } catch (error) {
      if (error instanceof ToolContractError) refuse('Action arguments do not satisfy the server-owned tool contract.');
      throw error;
    }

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
      output = await generate({ maxOutputTokens, model: agent.model, prompt, provider: agent.provider });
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
          agentId: agent.agentId, parentId: agent.parentId, displayName: agent.displayName, framework: agent.framework, model: agent.model, ownerId: agent.ownerId, provider: agent.provider, status: agent.status,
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
      const { pathname, searchParams } = new URL(request.url, 'http://localhost');

      // ponytail: token-in-link login for the local demo; replace with SSO for multi-user.
      if (request.method === 'GET' && pathname === '/login') {
        if (!safeEqual(searchParams.get('token') ?? '', loginToken)) throw new HttpError(401, 'Invalid owner token. Use the link printed by the server.');
        response.writeHead(303, { location: '/', 'set-cookie': `maiam_session=${ownerSession}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800` });
        response.end();
        return;
      }
      const staticFile = request.method === 'GET' && staticFiles[pathname];

      if (staticFile) {
        const headers = {
          'content-security-policy': "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
          'content-type': staticFile[1],
          'x-content-type-options': 'nosniff'
        };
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
          const [status, payload, headers] = await handler(request, match.slice(1));
          send(response, status, payload, headers);
          return;
        }
      }
      send(response, 404, { error: 'Not found.' });
    } catch (error) {
      if (error instanceof HttpError) {
        send(response, error.status, { error: error.message, ...error.extra });
      } else {
        console.error(error);
        send(response, 500, { error: 'Internal error.' });
      }
    }
  });
  server.on('close', () => persistence?.close());
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  const ownerToken = process.env.MAIAM_OWNER_TOKEN ?? randomBytes(18).toString('base64url');
  const server = createMaiamServer({
    databasePath: process.env.MAIAM_DB_PATH ?? join(root, '.maiam', 'maiam.sqlite'),
    ownerToken,
    onSeed: async ({ agent, apiKey }) => {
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
