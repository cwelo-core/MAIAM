import { randomUUID } from 'node:crypto';

const MAIAM_ESTIMATE_LABEL = 'MAIAM estimate';

function assertNonNegativeInteger(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer.`);
  }
}

function assertPositiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive safe integer.`);
  }
}

function assertIdentifier(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
}

function estimateMicros({ inputTokens, outputTokens, rateCard }) {
  return (inputTokens * rateCard.inputMicrosPerToken) + (outputTokens * rateCard.outputMicrosPerToken);
}

function freezeUsage({ inputTokens, outputTokens }) {
  return Object.freeze({ inputTokens, outputTokens, source: 'provider_reported' });
}

export class BudgetExceededError extends Error {
  constructor(scope) {
    super(`${scope} budget limit would be exceeded by this reservation.`);
    this.name = 'BudgetExceededError';
  }
}

export function createRateCard({ version, inputMicrosPerToken, outputMicrosPerToken }) {
  assertIdentifier(version, 'version');
  assertNonNegativeInteger(inputMicrosPerToken, 'inputMicrosPerToken');
  assertNonNegativeInteger(outputMicrosPerToken, 'outputMicrosPerToken');

  return Object.freeze({ version, inputMicrosPerToken, outputMicrosPerToken });
}

export function createUsageBudget({ agentLimitsMicros, initialState = null, onChange = null, rateCard, workspaceLimitMicros }) {
  if (!rateCard || typeof rateCard !== 'object') {
    throw new TypeError('rateCard is required.');
  }

  assertPositiveInteger(workspaceLimitMicros, 'workspaceLimitMicros');

  const agentLimits = new Map();
  for (const [agentId, limitMicros] of Object.entries(initialState?.agentLimits ?? agentLimitsMicros ?? {})) {
    assertIdentifier(agentId, 'agentId');
    assertPositiveInteger(limitMicros, `agent limit for ${agentId}`);
    agentLimits.set(agentId, limitMicros);
  }

  const reservations = new Map((initialState?.reservations ?? []).map((reservation) => [
    reservation.id,
    Object.freeze({
      ...reservation,
      maiamReservedEstimate: Object.freeze({ ...reservation.maiamReservedEstimate }),
      maximumUsage: Object.freeze({ ...reservation.maximumUsage })
    })
  ]));
  const committedByAgent = new Map(Object.entries(initialState?.committedByAgent ?? {}));
  const reservedByAgent = new Map(Object.entries(initialState?.reservedByAgent ?? {}));
  let workspaceCommittedMicros = initialState?.workspaceCommittedMicros ?? 0;
  let workspaceLimit = initialState?.workspaceLimitMicros ?? workspaceLimitMicros;
  let workspaceReservedMicros = initialState?.workspaceReservedMicros ?? 0;

  function exportState() {
    return {
      agentLimits: Object.fromEntries(agentLimits),
      committedByAgent: Object.fromEntries(committedByAgent),
      reservations: [...reservations.values()],
      reservedByAgent: Object.fromEntries(reservedByAgent),
      workspaceCommittedMicros,
      workspaceLimitMicros: workspaceLimit,
      workspaceReservedMicros
    };
  }

  const changed = () => onChange?.(exportState());

  function agentTotal(map, agentId) {
    return map.get(agentId) ?? 0;
  }

  function reserveUsage({ agentId, maximumInputTokens, maximumOutputTokens }) {
    assertIdentifier(agentId, 'agentId');
    assertNonNegativeInteger(maximumInputTokens, 'maximumInputTokens');
    assertNonNegativeInteger(maximumOutputTokens, 'maximumOutputTokens');

    if (!agentLimits.has(agentId)) {
      throw new BudgetExceededError(`Agent ${agentId}`);
    }

    const estimatedMicros = estimateMicros({
      inputTokens: maximumInputTokens,
      outputTokens: maximumOutputTokens,
      rateCard
    });
    const agentLimitMicros = agentLimits.get(agentId);

    if (workspaceCommittedMicros + workspaceReservedMicros + estimatedMicros > workspaceLimit) {
      throw new BudgetExceededError('Workspace');
    }

    if (agentTotal(committedByAgent, agentId) + agentTotal(reservedByAgent, agentId) + estimatedMicros > agentLimitMicros) {
      throw new BudgetExceededError(`Agent ${agentId}`);
    }

    const reservation = Object.freeze({
      agentId,
      id: randomUUID(),
      maiamReservedEstimate: Object.freeze({
        amountMicros: estimatedMicros,
        label: MAIAM_ESTIMATE_LABEL,
        rateCardVersion: rateCard.version
      }),
      maximumUsage: Object.freeze({ inputTokens: maximumInputTokens, outputTokens: maximumOutputTokens }),
      status: 'reserved'
    });

    reservations.set(reservation.id, reservation);
    workspaceReservedMicros += estimatedMicros;
    reservedByAgent.set(agentId, agentTotal(reservedByAgent, agentId) + estimatedMicros);
    changed();
    return reservation;
  }

  function reconcileUsage({ reservationId, providerUsage }) {
    assertIdentifier(reservationId, 'reservationId');
    const reservation = reservations.get(reservationId);
    if (!reservation) {
      throw new Error('Reservation was not found or has already been reconciled.');
    }

    const { inputTokens, outputTokens } = providerUsage ?? {};
    assertNonNegativeInteger(inputTokens, 'providerUsage.inputTokens');
    assertNonNegativeInteger(outputTokens, 'providerUsage.outputTokens');

    if (inputTokens > reservation.maximumUsage.inputTokens || outputTokens > reservation.maximumUsage.outputTokens) {
      throw new Error('Provider usage exceeds the reserved token bounds.');
    }

    const estimatedMicros = estimateMicros({ inputTokens, outputTokens, rateCard });
    reservations.delete(reservationId);
    workspaceReservedMicros -= reservation.maiamReservedEstimate.amountMicros;
    workspaceCommittedMicros += estimatedMicros;
    reservedByAgent.set(reservation.agentId, agentTotal(reservedByAgent, reservation.agentId) - reservation.maiamReservedEstimate.amountMicros);
    committedByAgent.set(reservation.agentId, agentTotal(committedByAgent, reservation.agentId) + estimatedMicros);
    changed();

    return Object.freeze({
      agentId: reservation.agentId,
      maiamEstimate: Object.freeze({
        amountMicros: estimatedMicros,
        label: MAIAM_ESTIMATE_LABEL,
        rateCardVersion: rateCard.version
      }),
      providerUsage: freezeUsage({ inputTokens, outputTokens }),
      reservationId,
      status: 'reconciled'
    });
  }

  function snapshot(agentId) {
    if (agentId !== undefined) {
      assertIdentifier(agentId, 'agentId');
      if (!agentLimits.has(agentId)) {
        throw new Error(`No budget is configured for agent ${agentId}.`);
      }

      const committedMicros = agentTotal(committedByAgent, agentId);
      const reservedMicros = agentTotal(reservedByAgent, agentId);
      const limitMicros = agentLimits.get(agentId);
      return Object.freeze({
        availableMicros: limitMicros - committedMicros - reservedMicros,
        committedMicros,
        limitMicros,
        reservedMicros
      });
    }

    return Object.freeze({
      availableMicros: workspaceLimit - workspaceCommittedMicros - workspaceReservedMicros,
      committedMicros: workspaceCommittedMicros,
      limitMicros: workspaceLimit,
      reservedMicros: workspaceReservedMicros
    });
  }

  function setWorkspaceLimit(limitMicros) {
    assertPositiveInteger(limitMicros, 'workspaceLimitMicros');
    workspaceLimit = limitMicros;
    changed();
  }

  function setAgentLimit(agentId, limitMicros) {
    assertIdentifier(agentId, 'agentId');
    assertPositiveInteger(limitMicros, `agent limit for ${agentId}`);
    agentLimits.set(agentId, limitMicros);
    changed();
  }

  // Releases a reservation when dispatch fails, so a provider error never burns budget.
  function releaseReservation(reservationId) {
    const reservation = reservations.get(reservationId);
    if (!reservation) return;
    reservations.delete(reservationId);
    workspaceReservedMicros -= reservation.maiamReservedEstimate.amountMicros;
    reservedByAgent.set(reservation.agentId, agentTotal(reservedByAgent, reservation.agentId) - reservation.maiamReservedEstimate.amountMicros);
    changed();
  }

  return Object.freeze({ exportState, reconcileUsage, releaseReservation, reserveUsage, setAgentLimit, setWorkspaceLimit, snapshot, rateCard });
}
