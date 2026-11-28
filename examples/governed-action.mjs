// Shared fail-closed transport for framework adapters. It holds no tool credentials.
export class MaiamRefusal extends Error {}

async function callJson({ baseUrl, agentKey, fetchImpl, method, path, body }) {
  let response;
  try {
    response = await fetchImpl(new URL(path, baseUrl), {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { authorization: `Bearer ${agentKey}`, 'content-type': 'application/json' },
      method
    });
  } catch {
    throw new MaiamRefusal('MAIAM is unreachable; action refused.');
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new MaiamRefusal('MAIAM returned an invalid response; action refused.');
  }
  if (!response.ok) throw new MaiamRefusal(`MAIAM refused the action (${response.status}).`);
  return payload;
}

export async function governedAction({ action, agentKey, baseUrl, fetchImpl = fetch }) {
  const proposal = await callJson({ agentKey, baseUrl, body: action, fetchImpl, method: 'POST', path: '/api/v1/actions' });
  const decision = proposal?.decision;
  if (decision?.decision === 'approval_required') return { decision, status: 'awaiting_owner_approval' };
  if (decision?.decision !== 'allow' || proposal.executable !== true) {
    throw new MaiamRefusal('MAIAM did not explicitly allow this action; action refused.');
  }
  return executeAllowedAction({ action, agentKey, baseUrl, decisionId: decision.decisionId, fetchImpl });
}

export async function executeApprovedAction({ action, agentKey, baseUrl, decisionId, fetchImpl = fetch }) {
  const current = await callJson({ agentKey, baseUrl, fetchImpl, method: 'GET', path: `/api/v1/actions/${encodeURIComponent(decisionId)}` });
  if (current?.decision?.status !== 'approved' || current.executable !== true) {
    throw new MaiamRefusal('MAIAM has not explicitly approved this exact action; action refused.');
  }
  return executeAllowedAction({ action, agentKey, baseUrl, decisionId, fetchImpl });
}

async function executeAllowedAction({ action, agentKey, baseUrl, decisionId, fetchImpl }) {
  const execution = await callJson({ agentKey, baseUrl, body: action, fetchImpl, method: 'POST', path: `/api/v1/actions/${encodeURIComponent(decisionId)}/execute` });
  return { ...execution, status: 'executed' };
}
