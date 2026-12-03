// DOM-free offboarding board and step rules. Server and page both import this.

export const STEP_STATUSES = ['pending', 'running', 'done', 'failed', 'unverified', 'verified'];

export const BOARD_BUCKETS = ['upcoming', 'ongoing', 'needs_attention', 'verified'];

const step = (id, title) => ({
  id, title, status: 'pending', reason: null, checkedAt: null, manual: false
});

export function initialOffboardingSteps() {
  return [
    step('remove', 'Remove access in Slack'),
    step('readback', 'Confirm in a fresh Slack read'),
    step('evidence', 'Keep the evidence record')
  ];
}

function withStep(steps, id, patch) {
  return (steps ?? initialOffboardingSteps()).map((entry) => (
    entry.id === id ? { ...entry, ...patch } : entry
  ));
}

export function applyOffboardingAttest(steps, at) {
  return withStep(steps, 'remove', {
    status: 'done', manual: true, reason: 'Owner confirmed the manual removal.', checkedAt: at
  });
}

export function applyOffboardingReadback(steps, readback) {
  const at = readback.checkedAt ?? new Date().toISOString();
  if (readback.status === 'provider_verified') {
    return withStep(
      withStep(steps, 'readback', {
        status: 'verified', manual: false, reason: 'Fresh Slack read shows the account deactivated.', checkedAt: at
      }),
      'evidence',
      { status: 'verified', manual: false, reason: 'Verified outcome is in the evidence record.', checkedAt: at }
    );
  }
  if (readback.status === 'still_active') {
    return withStep(steps, 'readback', {
      status: 'failed', manual: false,
      reason: 'Fresh Slack read still shows the account active.', checkedAt: at
    });
  }
  return withStep(steps, 'readback', {
    status: 'unverified', manual: false,
    reason: readback.reason ?? 'Slack could not be checked.', checkedAt: at
  });
}

export function applyOffboardingManual(steps, stepId, at) {
  const current = (steps ?? initialOffboardingSteps()).find((entry) => entry.id === stepId);
  if (!current) return { ok: false, error: 'Unknown offboarding step.' };
  if (stepId === 'evidence') {
    return { ok: false, error: 'Evidence is recorded automatically. Download it from the task.' };
  }
  if (stepId === 'remove') {
    return {
      ok: true,
      steps: withStep(steps, 'remove', {
        status: 'done', manual: true, reason: 'Owner marked the removal done manually.', checkedAt: at
      })
    };
  }
  if (current.status !== 'failed' && current.status !== 'unverified') {
    return { ok: false, error: 'Only a failed or unverified step can be marked done manually.' };
  }
  return {
    ok: true,
    steps: withStep(steps, stepId, {
      status: 'done', manual: true,
      reason: 'Marked done manually. Slack was not re-verified for this step.', checkedAt: at
    })
  };
}

export function applyOffboardingRetry(steps, stepId, at) {
  const current = (steps ?? initialOffboardingSteps()).find((entry) => entry.id === stepId);
  if (!current) return { ok: false, error: 'Unknown offboarding step.' };
  if (stepId !== 'readback') {
    return { ok: false, error: 'Only the Slack read step can be retried.' };
  }
  if (current.status !== 'failed' && current.status !== 'unverified') {
    return { ok: false, error: 'Only a failed or unverified Slack read can be retried.' };
  }
  return {
    ok: true,
    steps: withStep(steps, 'readback', {
      status: 'running', manual: false, reason: 'Retrying the Slack read.', checkedAt: at
    })
  };
}

/** Board tile for one task. Verified only when the provider read succeeded. */
export function boardBucket(task) {
  if (!task) return 'upcoming';
  if (task.status === 'provider_verified') return 'verified';
  if (task.status === 'still_active') return 'needs_attention';
  const steps = task.steps ?? [];
  if (steps.some((entry) => entry.status === 'failed' || entry.status === 'unverified')) {
    return 'needs_attention';
  }
  if (task.readback?.status === 'unavailable') return 'needs_attention';
  if (task.status === 'awaiting_verification' || task.ownerAttestation || task.readback) {
    return 'ongoing';
  }
  return 'upcoming';
}

export function boardCounts(tasks) {
  const counts = { upcoming: 0, ongoing: 0, needs_attention: 0, verified: 0 };
  for (const task of tasks ?? []) counts[boardBucket(task)] += 1;
  return counts;
}

export const boardLabels = {
  upcoming: 'Upcoming',
  ongoing: 'Ongoing',
  needs_attention: 'Needs attention',
  verified: 'Verified'
};

export const stepStatusLabels = {
  pending: 'Pending',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  unverified: 'Unverified',
  verified: 'Verified'
};
