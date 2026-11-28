const agentIdPattern = /^agent_[a-z0-9_]+$/;

function normalizeAgent(agent) {
  if (!agentIdPattern.test(agent.agentId)) {
    throw new Error('Agent IDs must start with agent_ and contain lowercase letters, numbers, or underscores.');
  }

  if (!agent.displayName?.trim() || !agent.ownerId?.trim()) {
    throw new Error('Agents require a display name and accountable owner.');
  }

  return Object.freeze({
    agentId: agent.agentId,
    allowedTools: Object.freeze([...(agent.allowedTools ?? [])]),
    displayName: agent.displayName.trim(),
    model: agent.model ?? 'unconfigured',
    ownerId: agent.ownerId.trim(),
    provider: agent.provider ?? 'unconfigured',
    status: agent.status ?? 'active'
  });
}

export class AgentRegistry {
  #agents = new Map();

  register(agent) {
    const registeredAgent = normalizeAgent(agent);

    if (this.#agents.has(registeredAgent.agentId)) {
      throw new Error(`Agent ${registeredAgent.agentId} is already registered.`);
    }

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
    const agent = this.get(agentId);

    if (!agent) {
      throw new Error('Unknown agent identity.');
    }

    const suspendedAgent = Object.freeze({ ...agent, status: 'suspended' });
    this.#agents.set(agentId, suspendedAgent);
    return suspendedAgent;
  }
}
