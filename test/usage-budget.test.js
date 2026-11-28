import assert from 'node:assert/strict';
import test from 'node:test';

import { BudgetExceededError, createRateCard, createUsageBudget } from '../src/usage-budget.js';

function createBudget() {
  return createUsageBudget({
    agentLimitsMicros: { agent_support: 100 },
    rateCard: createRateCard({
      inputMicrosPerToken: 2,
      outputMicrosPerToken: 8,
      version: '2026-11-28.1'
    }),
    workspaceLimitMicros: 150
  });
}

test('reservations conservatively block the per-agent and workspace limits', () => {
  const budget = createBudget();

  budget.reserveUsage({ agentId: 'agent_support', maximumInputTokens: 10, maximumOutputTokens: 10 });
  assert.throws(
    () => budget.reserveUsage({ agentId: 'agent_support', maximumInputTokens: 1, maximumOutputTokens: 1 }),
    BudgetExceededError
  );

  const workspaceLimitedBudget = createUsageBudget({
    agentLimitsMicros: { agent_support: 200 },
    rateCard: createRateCard({ inputMicrosPerToken: 2, outputMicrosPerToken: 8, version: '2026-11-28.1' }),
    workspaceLimitMicros: 99
  });
  assert.throws(
    () => workspaceLimitedBudget.reserveUsage({ agentId: 'agent_support', maximumInputTokens: 10, maximumOutputTokens: 10 }),
    BudgetExceededError
  );
});

test('reconciliation releases a conservative reservation and commits the MAIAM estimate', () => {
  const budget = createBudget();
  const reservation = budget.reserveUsage({ agentId: 'agent_support', maximumInputTokens: 10, maximumOutputTokens: 10 });

  const reconciliation = budget.reconcileUsage({
    providerUsage: { inputTokens: 5, outputTokens: 5 },
    reservationId: reservation.id
  });

  assert.equal(reconciliation.maiamEstimate.amountMicros, 50);
  assert.deepEqual(budget.snapshot(), {
    availableMicros: 100,
    committedMicros: 50,
    limitMicros: 150,
    reservedMicros: 0
  });
  assert.doesNotThrow(() => budget.reserveUsage({ agentId: 'agent_support', maximumInputTokens: 5, maximumOutputTokens: 5 }));
});

test('provider-reported token usage remains distinct from the labelled MAIAM estimate', () => {
  const budget = createBudget();
  const reservation = budget.reserveUsage({ agentId: 'agent_support', maximumInputTokens: 10, maximumOutputTokens: 10 });

  const reconciliation = budget.reconcileUsage({
    providerUsage: { inputTokens: 3, outputTokens: 4 },
    reservationId: reservation.id
  });

  assert.deepEqual(reconciliation.providerUsage, {
    inputTokens: 3,
    outputTokens: 4,
    source: 'provider_reported'
  });
  assert.deepEqual(reconciliation.maiamEstimate, {
    amountMicros: 38,
    label: 'MAIAM estimate',
    rateCardVersion: '2026-11-28.1'
  });
  assert.equal('amountMicros' in reconciliation.providerUsage, false);
});
