import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyOffboardingAttest, applyOffboardingManual, applyOffboardingReadback, applyOffboardingRetry,
  boardBucket, boardCounts, initialOffboardingSteps
} from '../public/offboarding.js';

const byId = (steps) => Object.fromEntries(steps.map((step) => [step.id, step]));

test('a new task starts with three pending steps and sits in Upcoming', () => {
  const steps = initialOffboardingSteps();
  assert.equal(steps.length, 3);
  assert.ok(steps.every((step) => step.status === 'pending'));
  assert.equal(boardBucket({ status: 'awaiting_removal', steps }), 'upcoming');
});

test('owner attestation completes the remove step and moves the task to Ongoing', () => {
  const steps = applyOffboardingAttest(initialOffboardingSteps(), '2026-12-03T12:00:00.000Z');
  assert.equal(byId(steps).remove.status, 'done');
  assert.equal(byId(steps).remove.manual, true);
  assert.equal(boardBucket({
    status: 'awaiting_verification', ownerAttestation: { confirmedAt: '2026-12-03T12:00:00.000Z' }, steps
  }), 'ongoing');
});

test('a still-active read fails the readback step and Needs attention', () => {
  const steps = applyOffboardingReadback(initialOffboardingSteps(), {
    status: 'still_active', checkedAt: '2026-12-03T12:01:00.000Z'
  });
  assert.equal(byId(steps).readback.status, 'failed');
  assert.equal(boardBucket({ status: 'still_active', steps, readback: { status: 'still_active' } }), 'needs_attention');
});

test('an unreadable Slack read is Unverified, never Verified', () => {
  const steps = applyOffboardingReadback(initialOffboardingSteps(), {
    status: 'unavailable', reason: 'stale_sync', checkedAt: '2026-12-03T12:01:00.000Z'
  });
  assert.equal(byId(steps).readback.status, 'unverified');
  assert.notEqual(byId(steps).readback.status, 'verified');
  assert.equal(boardBucket({
    status: 'awaiting_verification', steps, readback: { status: 'unavailable', reason: 'stale_sync' }
  }), 'needs_attention');
});

test('provider verification is the only green board bucket', () => {
  const steps = applyOffboardingReadback(initialOffboardingSteps(), {
    status: 'provider_verified', checkedAt: '2026-12-03T12:02:00.000Z'
  });
  assert.equal(byId(steps).readback.status, 'verified');
  assert.equal(byId(steps).evidence.status, 'verified');
  assert.equal(boardBucket({ status: 'provider_verified', steps }), 'verified');
});

test('retry and manual only touch the failed step', () => {
  const failed = applyOffboardingReadback(initialOffboardingSteps(), {
    status: 'still_active', checkedAt: '2026-12-03T12:01:00.000Z'
  });
  const running = applyOffboardingRetry(failed, 'readback', '2026-12-03T12:03:00.000Z');
  assert.equal(running.ok, true);
  assert.equal(byId(running.steps).readback.status, 'running');
  assert.equal(byId(running.steps).remove.status, 'pending');

  const manual = applyOffboardingManual(failed, 'readback', '2026-12-03T12:04:00.000Z');
  assert.equal(manual.ok, true);
  assert.equal(byId(manual.steps).readback.status, 'done');
  assert.equal(byId(manual.steps).readback.manual, true);
  assert.equal(boardBucket({
    status: 'still_active', steps: manual.steps, readback: { status: 'still_active' }
  }), 'needs_attention', 'manual never invents Verified');
});

test('board counts match the stored tasks', () => {
  const counts = boardCounts([
    { status: 'awaiting_removal', steps: initialOffboardingSteps() },
    { status: 'awaiting_verification', ownerAttestation: {}, steps: applyOffboardingAttest(initialOffboardingSteps(), 't') },
    { status: 'still_active', steps: applyOffboardingReadback(initialOffboardingSteps(), { status: 'still_active', checkedAt: 't' }) },
    { status: 'provider_verified', steps: applyOffboardingReadback(initialOffboardingSteps(), { status: 'provider_verified', checkedAt: 't' }) }
  ]);
  assert.deepEqual(counts, { upcoming: 1, ongoing: 1, needs_attention: 1, verified: 1 });
});
