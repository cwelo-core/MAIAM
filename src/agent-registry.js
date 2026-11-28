import { createHash, randomBytes } from 'node:crypto';

const agentIdPattern = /^agent_[a-z0-9_]+$/;
const frameworkPattern = /^[a-z][a-z0-9_-]{0,63}$/;

function normalizeAgent(agent) {
  if (!agentIdPattern.test(agent.agentId)) {
    throw new Error('Agent IDs must start with agent_ and contain lowercase letters, numbers, or underscores.');
  }

  if (!agent.displayName?.trim() || !agent.ownerId?.trim()) {
    throw new Error('Agents require a display name and accountable owner.');
  }

  const framework = agent.framework ?? 'custom';
  if (typeof framework !== 'string' || !frameworkPattern.test(framework)) {
    throw new Error('framework must be a short lowercase identifier.');
  }

  return Object.freeze({
    agentId: agent.agentId,
    allowedTools: Object.freeze([...(agent.allowedTools ?? [])]),
    displayName: agent.displayName.trim(),
    framework,
    model: agent.model ?? 'unconfigured',
    ownerId: agent.ownerId.trim(),
    parentId: agent.parentId ?? null,
    provider: agent.provider ?? 'unconfigured',
    status: agent.status ?? 'active'
  });
}

const hashKey = (key) => createHash('sha256').update(key).digest('hex');

export class AgentRegistry {
  #agents = new Map();
  #keyHashes = new Map(); // sha256(key) -> agentId; plaintext keys are never stored.
  #persistence;

  constructor({ agents = [], keyHashes = [], persistence = null } = {}) {
    this.#persistence = persistence;
    for (const agent of agents) this.#agents.set(agent.agentId, normalizeAgent(agent));
    for (const [keyHash, agentId] of keyHashes) this.#keyHashes.set(keyHash, agentId);
  }

  // Returns the plaintext key exactly once. Identity comes from this credential, never from a request body.
  issueKey(agentId) {
    if (!this.get(agentId)) throw new Error('Unknown agent identity.');
    const key = `mk_${agentId}_${randomBytes(24).toString('base64url')}`;
    const keyHash = hashKey(key);
    this.#persistence?.saveKeyHash(keyHash, agentId);
    this.#keyHashes.set(keyHash, agentId);
    return key;
  }

  authenticate(key) {
    if (typeof key !== 'string' || !key.startsWith('mk_')) return null;
    const agentId = this.#keyHashes.get(hashKey(key));
    return agentId ? this.get(agentId) : null;
  }

  list() {
    return [...this.#agents.values()];
  }

  register(agent) {
    const registeredAgent = normalizeAgent(agent);

    if (this.#agents.has(registeredAgent.agentId)) {
      throw new Error(`Agent ${registeredAgent.agentId} is already registered.`);
    }

    this.#persistence?.saveAgent(registeredAgent);
    this.#agents.set(registeredAgent.agentId, registeredAgent);
    return registeredAgent;
  }

  get(agentId) {
    return this.#agents.get(agentId) ?? null;
  }

  requireActive(agentId, tool) {
    const agent = this.get(agentId);

    if (!agent) {
      throw new Error('Unknown agent identity.');
    }

    if (agent.status !== 'active') {
      throw new Error('Agent identity is not active.');
    }

    if (!agent.allowedTools.includes(tool)) {
      throw new Error('Tool is not declared for this agent identity.');
    }

    return agent;
  }

  suspend(agentId) {
    return this.#setStatus(agentId, 'suspended');
  }

  // Owner-managed access: grant or revoke one declared tool.
  setTool(agentId, tool, enabled) {
    const agent = this.get(agentId);
    if (!agent) throw new Error('Unknown agent identity.');
    const tools = new Set(agent.allowedTools);
    if (enabled) tools.add(tool); else tools.delete(tool);
    const updated = Object.freeze({ ...agent, allowedTools: Object.freeze([...tools]) });
    this.#persistence?.saveAgent(updated);
    this.#agents.set(agentId, updated);
    return updated;
  }

  resume(agentId) {
    return this.#setStatus(agentId, 'active');
  }

  #setStatus(agentId, status) {
    const agent = this.get(agentId);

    if (!agent) {
      throw new Error('Unknown agent identity.');
    }

    const updatedAgent = Object.freeze({ ...agent, status });
    this.#persistence?.saveAgent(updatedAgent);
    this.#agents.set(agentId, updatedAgent);
    return updatedAgent;
  }
}
