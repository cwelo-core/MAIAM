import assert from 'node:assert/strict';
import test from 'node:test';

import { AgentRegistry } from '../src/agent-registry.js';

test('an active registered agent can use only its declared tools', () => {
  const registry = new AgentRegistry();
  registry.register({
    agentId: 'agent_support',
    allowedTools: ['send_email'],
    displayName: 'Support Cat',
    ownerId: 'owner_123'
  });

  assert.equal(registry.requireActive('agent_support', 'send_email').ownerId, 'owner_123');
  assert.throws(() => registry.requireActive('agent_support', 'delete_customer'), /not declared/);
});

test('a suspended agent cannot make requests', () => {
  const registry = new AgentRegistry();
  registry.register({
    agentId: 'agent_support',
    allowedTools: ['send_email'],
    displayName: 'Support Cat',
    ownerId: 'owner_123'
  });
  registry.suspend('agent_support');

  assert.throws(() => registry.requireActive('agent_support', 'send_email'), /not active/);
});
