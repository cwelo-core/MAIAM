import assert from 'node:assert/strict';
import test from 'node:test';

import { AuditLedger } from '../src/audit-ledger.js';

test('the ledger links ordered events and detects an edited payload', () => {
  const ledger = new AuditLedger();
  const first = ledger.append({
    actor: 'maiam_policy',
    correlationId: 'decision_123',
    payload: { decision: 'approval_required' },
    policyVersion: '2026-11-28.1',
    type: 'policy_evaluated'
  });
  const second = ledger.append({
    actor: 'owner_123',
    correlationId: 'decision_123',
    payload: { decision: 'approved' },
    policyVersion: '2026-11-28.1',
    type: 'approval_recorded'
  });

  assert.equal(second.previousHash, first.eventHash);
  assert.equal(ledger.verify(), true);
  assert.throws(() => {
    ledger.events()[0].payload.decision = 'blocked';
  });
  assert.equal(ledger.verify(), true);
});
