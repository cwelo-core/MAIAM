import { createHash, randomUUID } from 'node:crypto';

function canonicalize(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Ledger data must not contain non-finite numbers.');
    }

    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }

  if (typeof value === 'object' && value) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(',')}}`;
  }

  throw new TypeError('Ledger data must be JSON-compatible.');
}

function digest(value) {
  return createHash('sha256').update(canonicalize(value)).digest('hex');
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }

  return value;
}

function hashableEvent(event) {
  const { eventHash, ...eventWithoutHash } = event;
  return eventWithoutHash;
}

export class AuditLedger {
  #events = [];

  append({ actor, agentId = null, correlationId, payload = {}, policyVersion = null, type }) {
    if (!actor || !correlationId || !type) {
      throw new Error('Audit events require an actor, correlation ID, and type.');
    }

    const previousEvent = this.#events.at(-1);
    const event = {
      actor,
      agentId,
      correlationId,
      eventHash: null,
      id: randomUUID(),
      occurredAt: new Date().toISOString(),
      payload: deepFreeze(structuredClone(payload)),
      payloadDigest: digest(payload),
      policyVersion,
      previousHash: previousEvent?.eventHash ?? null,
      sequence: this.#events.length + 1,
      type
    };
    event.eventHash = digest(hashableEvent(event));
    const storedEvent = Object.freeze(event);
    this.#events.push(storedEvent);
    return storedEvent;
  }

  events() {
    return [...this.#events];
  }

  verify() {
    let previousHash = null;

    return this.#events.every((event, index) => {
      const expectedHash = digest(hashableEvent(event));
      const valid = event.sequence === index + 1
        && event.previousHash === previousHash
        && event.eventHash === expectedHash
        && event.payloadDigest === digest(event.payload);
      previousHash = event.eventHash;
      return valid;
    });
  }
}
