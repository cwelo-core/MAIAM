import { randomUUID } from 'node:crypto';

import { digest } from './canonical.js';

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
  #persistence;

  constructor({ events = [], persistence = null } = {}) {
    this.#persistence = persistence;
    this.#events = events.map((event) => Object.freeze({ ...event, payload: deepFreeze(structuredClone(event.payload)) }));
  }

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
    this.#persistence?.appendLedger(storedEvent);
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
