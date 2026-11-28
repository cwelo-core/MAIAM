import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { AgentRegistry } from './agent-registry.js';
import { AuditLedger } from './audit-ledger.js';
import { Decision, approveDecision, evaluateAction, mayExecute } from './policy-engine.js';

const publicDirectory = join(dirname(fileURLToPath(import.meta.url)), '../public');
const policyVersion = '2026-11-28.1';
const demoRules = [
  {
    agentIds: ['agent_support'],
    decision: Decision.APPROVAL_REQUIRED,
    reason: 'External customer communication requires owner approval.',
    risks: ['high'],
    tools: ['send_email']
  },
  {
    agentIds: ['*'],
    decision: Decision.BLOCK,
    reason: 'No matching backend policy rule.',
    risks: ['*'],
    tools: ['*']
  }
];

const staticFiles = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }]
]);

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createMaiamServer() {
  const pendingActions = new Map();
  const agents = new AgentRegistry();
  const auditLedger = new AuditLedger();
  agents.register({
    agentId: 'agent_support',
    allowedTools: ['send_email'],
    displayName: 'Support Cat',
    model: 'unconfigured',
    ownerId: 'workspace_owner',
    provider: 'unconfigured'
  });

  return createServer(async (request, response) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    const staticFile = staticFiles.get(url.pathname);

    if (request.method === 'GET' && staticFile) {
      const content = await readFile(join(publicDirectory, staticFile.file));
      response.writeHead(200, {
        'content-security-policy': "default-src 'self'; style-src 'self'; script-src 'self'",
        'content-type': staticFile.type
      });
      response.end(content);
      return;
    }

    if (request.method === 'GET' && url.pathname === '/api/audit') {
      sendJson(response, 200, {
        events: auditLedger.events().map((event) => ({
          details: event.payload,
          id: event.id,
          occurredAt: event.occurredAt,
          type: event.type
        })),
        verified: auditLedger.verify()
      });
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/policy/evaluate') {
      try {
        const { action } = await readJson(request);
        const agent = agents.requireActive(action.agentId, action.tool);
        const decision = evaluateAction({ action, policyVersion, rules: demoRules });
        pendingActions.set(decision.decisionId, { action, decision });
        auditLedger.append({
          actor: 'maiam_policy',
          agentId: action.agentId,
          correlationId: decision.decisionId,
          payload: {
            agentId: agent.agentId,
            decision: decision.decision,
            decisionId: decision.decisionId,
            tool: action.tool
          },
          policyVersion,
          type: 'policy_evaluated'
        });
        sendJson(response, 201, { decision, executable: mayExecute({ action, decision }) });
      } catch (error) {
        sendJson(response, 400, { error: error.message });
      }
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/policy/approve') {
      try {
        const { approverId, decisionId } = await readJson(request);
        const record = pendingActions.get(decisionId);

        if (!record) {
          sendJson(response, 404, { error: 'Pending decision not found.' });
          return;
        }

        const decision = approveDecision({
          action: record.action,
          approverId,
          decision: record.decision
        });
        pendingActions.set(decisionId, { ...record, decision });
        auditLedger.append({
          actor: approverId,
          agentId: record.action.agentId,
          correlationId: decisionId,
          payload: {
            approverId,
            decisionId,
            executionAllowed: mayExecute({ action: record.action, decision })
          },
          policyVersion: decision.policyVersion,
          type: 'approval_recorded'
        });
        sendJson(response, 200, { decision, executable: mayExecute({ action: record.action, decision }) });
      } catch (error) {
        sendJson(response, 400, { error: error.message });
      }
      return;
    }

    sendJson(response, 404, { error: 'Not found.' });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  createMaiamServer().listen(port, () => {
    console.log(`MAIAM is running at http://localhost:${port}`);
  });
}
