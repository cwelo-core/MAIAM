import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSummary, connectorCatalog, needsAttention, PREVIEW_ACCOUNT_LIMIT, slackChecks, slackConnector, STALE_HOURS } from '../public/connections.js';
import { MAX_SAVED_ACCOUNTS } from '../src/workforce-preview.js';

const now = Date.parse('2026-12-02T12:00:00Z');
const read = (fields = {}) => ({
  workspace: { id: 'T1', name: 'Test Slack' }, connection: 'slack:T1', observedAt: '2026-12-02T11:55:00Z',
  emailVisibility: 'available', scopes: ['users:read', 'users:read.email'],
  accounts: [{ id: 'U1', email: 'a@example.test' }, { id: 'U2', email: '' }], ...fields
});
const slack = (fields = {}) => ({ configured: true, snapshot: null, error: null, disconnected: false, ...fields });
const connector = (fields) => slackConnector(slack(fields), now);
const stateOf = (fields) => connector(fields).state;
const byId = (checks) => Object.fromEntries(checks.map((check) => [check.id, check]));

test('Slack connector uses Corma states for every situation', () => {
  assert.equal(stateOf({ configured: false }), 'Available', 'A6: no token means not connected yet, which is Available');
  assert.equal(stateOf({}), 'Available', 'token present, no read yet');
  assert.equal(stateOf({ snapshot: read() }), 'Connected');
  assert.equal(stateOf({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' }), 'Invalid credentials');
  assert.equal(stateOf({ error: 'SLACK_AUTH_REJECTED' }), 'Invalid credentials');
  assert.equal(stateOf({ snapshot: read(), error: 'SLACK_MISSING_SCOPE' }), 'Needs configuration');
  assert.equal(stateOf({ snapshot: read(), error: 'SLACK_WORKSPACE_MISMATCH' }), 'Needs configuration');
  assert.equal(stateOf({ error: 'SLACK_TIMEOUT' }), 'Needs configuration', 'first read failed');
  assert.equal(stateOf({ snapshot: read(), error: 'SLACK_TIMEOUT' }), 'Connected', 'a later failure keeps the last good read');
  assert.equal(stateOf({ disconnected: true, retired: { workspace: { name: 'Old' } } }), 'Available');
  assert.equal(stateOf({ disconnected: true, error: 'SLACK_AUTH_REJECTED' }), 'Invalid credentials');
});

test('A3: a reconnect that fails on scope or workspace needs configuration, not Available', () => {
  assert.equal(stateOf({ disconnected: true, error: 'SLACK_MISSING_SCOPE' }), 'Needs configuration');
  assert.equal(stateOf({ disconnected: true, error: 'SLACK_WORKSPACE_MISMATCH' }), 'Needs configuration');
  assert.equal(stateOf({ disconnected: true, error: 'SLACK_MISSING_SCOPE', retired: { workspace: { name: 'Old' } } }), 'Needs configuration');
  assert.equal(stateOf({ disconnected: true }), 'Available', 'a plain disconnect stays Available');
  assert.equal(stateOf({ disconnected: true, error: 'SLACK_TIMEOUT' }), 'Available', 'a transient failure after disconnect is not a setup problem');
});

test('every failure gives a plain reason and Connected carries none when healthy', () => {
  assert.equal(connector({ snapshot: read() }).reason, null);
  assert.match(connector({ snapshot: read(), error: 'SLACK_RATE_LIMITED' }).reason, /rate limiting.*previous complete read/);
  assert.match(connector({ snapshot: read({ observedAt: '2026-11-30T00:00:00Z' }) }).reason, /24 hours old/);
  assert.match(connector({ configured: false }).reason, /No token on the server.*MAIAM_SLACK_TOKEN/);
  assert.match(connector({ snapshot: read({ emailVisibility: 'unavailable' }) }).reason, /users:read.email/);
  for (const state of [slack({ error: 'SLACK_AUTH_REJECTED' }), slack({ error: 'NEW_UNKNOWN_CODE' }), slack({ configured: false })]) {
    const { reason } = slackConnector(state, now);
    assert.ok(reason && !/undefined|\[object/.test(reason));
  }
});

test('A9: every reason that applies is shown, not only the first', () => {
  const both = connector({ snapshot: read({ observedAt: '2026-11-30T00:00:00Z', emailVisibility: 'unavailable' }) });
  assert.match(both.reason, /24 hours old/);
  assert.match(both.reason, /users:read.email/);
  assert.equal(both.reasons.length, 2);
  const all = connector({ snapshot: read({ observedAt: '2026-11-30T00:00:00Z', emailVisibility: 'unavailable' }), error: 'SLACK_RATE_LIMITED' });
  assert.equal(all.reasons.length, 3);
  assert.equal(connector({ snapshot: read() }).reasons.length, 0);
});

test('A8: a token with spaces or line breaks gets its own message and is a setup problem', () => {
  const spaced = connector({ error: 'SLACK_TOKEN_REQUIRED' });
  assert.equal(spaced.state, 'Needs configuration');
  assert.match(spaced.reason, /spaces or line breaks/);
  assert.doesNotMatch(spaced.reason, /Try again\.$/);
  const checks = byId(slackChecks(slack({ error: 'SLACK_TOKEN_REQUIRED' })));
  assert.equal(checks.token.status, 'fail', 'the token check must not say Passed');
  assert.match(checks.token.fix, /restart/);
  assert.equal(checks.accepted.status, 'waiting');
});

test('last data collected and reads come only from a real read', () => {
  const none = connector({});
  assert.equal(none.lastCollected, null);
  assert.match(none.reads[1], /not confirmed yet/);
  const done = connector({ snapshot: read() });
  assert.equal(done.lastCollected, '2026-12-02T11:55:00Z');
  assert.equal(done.reads[1], 'Email addresses');
  assert.match(connector({ snapshot: read({ emailVisibility: 'unavailable' }) }).reads[1], /not permitted/);
  assert.match(done.writes, /does not change Slack/);
});

test('P0-C: the card carries workspace, read and write chips, a failure flag and the right button', () => {
  const healthy = connector({ snapshot: read() });
  assert.equal(healthy.subtitle, 'Test Slack');
  assert.equal(healthy.readChip, '2 reads');
  assert.equal(healthy.writeChip, '0 writes');
  assert.equal(healthy.failing, false);
  assert.deepEqual(healthy.action, { kind: 'review', label: 'Review Slack checks' });
  assert.equal(healthy.secondary, null);

  const rejected = connector({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' });
  assert.equal(rejected.failing, true);
  assert.deepEqual(rejected.action, { kind: 'retest', label: 'Retest' });
  assert.deepEqual(rejected.secondary, { kind: 'review', label: 'Review Slack checks' });
  assert.equal(rejected.subtitle, 'Test Slack', 'the last known workspace stays visible');

  const noToken = connector({ configured: false });
  assert.equal(noToken.failing, false, 'Available is not a failure');
  assert.equal(noToken.subtitle, null);
  assert.deepEqual(noToken.action, { kind: 'connect', label: 'Connect Slack' });

  assert.equal(connector({ error: 'SLACK_MISSING_SCOPE' }).failing, true);
  assert.equal(connector({ error: 'SLACK_MISSING_SCOPE' }).readWarning, true);
  assert.equal(healthy.readWarning, false);
});

test('P0-C: the Connectors nav warns only when a tool needs attention', () => {
  assert.equal(needsAttention(connectorCatalog(slack({ snapshot: read() }), now)), false);
  assert.equal(needsAttention(connectorCatalog(slack({ configured: false }), now)), false, 'Available and Unavailable are not warnings');
  assert.equal(needsAttention(connectorCatalog(slack({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' }), now)), true);
  assert.equal(needsAttention(connectorCatalog(slack({ error: 'SLACK_MISSING_SCOPE' }), now)), true);
});

test('tools MAIAM cannot connect are Unavailable and never claim a read', () => {
  const [first, ...others] = connectorCatalog(slack({ snapshot: read() }), now);
  assert.equal(first.id, 'slack');
  assert.ok(others.length >= 3);
  for (const other of others) {
    assert.equal(other.state, 'Unavailable');
    assert.equal(other.lastCollected, null);
    assert.match(other.reads[0], /^Nothing yet/);
    assert.equal(other.action, null);
    assert.equal(other.failing, false);
  }
});

test('before any read the checks wait, except the token check', () => {
  const checks = byId(slackChecks(slack()));
  assert.equal(checks.token.status, 'pass');
  for (const id of ['accepted', 'workspace', 'scope-members', 'scope-email', 'email-visible', 'preview-limit']) assert.equal(checks[id].status, 'waiting', id);
  assert.equal(byId(slackChecks(slack({ configured: false }))).token.status, 'fail');
  assert.match(byId(slackChecks(slack({ configured: false }))).token.fix, /Do not paste the token/);
});

test('a healthy read passes every check and shows the workspace ID', () => {
  const checks = slackChecks(slack({ snapshot: read() }));
  assert.deepEqual(checks.map(({ status }) => status), ['pass', 'pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
  assert.match(byId(checks).workspace.detail, /Test Slack \(T1\)/);
  assert.match(byId(checks)['email-visible'].detail, /1 of 2 accounts/);
  assert.equal(checkSummary(checks), '7 of 7 checks passed');
});

test('A4: the preview account limit is a check, and it matches the server limit', () => {
  assert.equal(PREVIEW_ACCOUNT_LIMIT, MAX_SAVED_ACCOUNTS, 'the page and the preview must agree on the limit');
  const within = byId(slackChecks(slack({ snapshot: read() })))['preview-limit'];
  assert.equal(within.status, 'pass');
  assert.match(within.detail, /2 of 1,000/);
  const accounts = Array.from({ length: PREVIEW_ACCOUNT_LIMIT + 1 }, (_, i) => ({ id: `U${i}`, email: `u${i}@example.test` }));
  const over = byId(slackChecks(slack({ snapshot: read({ accounts }) })))['preview-limit'];
  assert.equal(over.status, 'fail');
  assert.match(over.detail, /1,001 of 1,000/);
  assert.ok(over.fix);
  const exact = byId(slackChecks(slack({ snapshot: read({ accounts: accounts.slice(0, PREVIEW_ACCOUNT_LIMIT) }) })))['preview-limit'];
  assert.equal(exact.status, 'pass', 'exactly at the limit is allowed');
});

test('a missing users:read.email permission fails with a fix, and no scope header is not reported as granted', () => {
  const missing = byId(slackChecks(slack({ snapshot: read({ emailVisibility: 'unavailable', scopes: ['users:read'], accounts: [{ id: 'U1', email: '' }] }) })));
  assert.equal(missing['scope-email'].status, 'fail');
  assert.match(missing['scope-email'].fix, /Add users:read.email/);
  assert.equal(missing['email-visible'].status, 'fail');
  assert.equal(missing['scope-members'].status, 'pass');
  const unknown = byId(slackChecks(slack({ snapshot: read({ emailVisibility: 'unknown', scopes: null, accounts: [{ id: 'U1', email: '' }] }) })));
  assert.equal(unknown['scope-email'].status, 'unknown');
  assert.notEqual(unknown['scope-email'].status, 'pass');
  assert.equal(unknown['email-visible'].status, 'unknown');
});

test('permission granted but no emails shown is a warning, not a pass', () => {
  const checks = byId(slackChecks(slack({ snapshot: read({ accounts: [{ id: 'U1', email: '' }] }) })));
  assert.equal(checks['scope-email'].status, 'pass');
  assert.equal(checks['email-visible'].status, 'warn');
  assert.ok(checks['email-visible'].fix);
  assert.equal(checkSummary(Object.values(checks)), '6 of 7 checks passed, 1 to fix');
});

test('rejected token, missing scope and wrong workspace each fail only their own check', () => {
  const rejected = byId(slackChecks(slack({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' })));
  assert.equal(rejected.accepted.status, 'fail');
  assert.match(rejected.accepted.fix, /Bot User OAuth Token/);
  assert.equal(rejected.token.status, 'pass');
  const scope = byId(slackChecks(slack({ error: 'SLACK_MISSING_SCOPE' })));
  assert.equal(scope['scope-members'].status, 'fail');
  assert.match(scope['scope-members'].fix, /users:read/);
  const mismatch = byId(slackChecks(slack({ snapshot: read(), error: 'SLACK_WORKSPACE_MISMATCH' })));
  assert.equal(mismatch.workspace.status, 'fail');
  assert.match(mismatch.workspace.fix, /Test Slack/);
});

test('A7: a missing scope or wrong workspace proves Slack accepted the token', () => {
  const scope = byId(slackChecks(slack({ error: 'SLACK_MISSING_SCOPE' })));
  assert.equal(scope.accepted.status, 'pass', 'auth.test succeeds before users.list refuses');
  assert.match(scope.accepted.detail, /accepted/);
  const mismatch = byId(slackChecks(slack({ error: 'SLACK_WORKSPACE_MISMATCH' })));
  assert.equal(mismatch.accepted.status, 'pass');
  assert.equal(byId(slackChecks(slack({ error: 'SLACK_AUTH_REJECTED' }))).accepted.status, 'fail', 'a rejected token is still a failure');
});

test('A2: fixes that need a new token end by telling the owner to sync, and read-based checks say they describe the last read', () => {
  const rejected = byId(slackChecks(slack({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' })));
  assert.match(rejected.accepted.fix, /Sync members/);
  assert.match(byId(slackChecks(slack({ configured: false }))).token.fix, /Sync members/);
  assert.match(byId(slackChecks(slack({ error: 'SLACK_MISSING_SCOPE' })))['scope-members'].fix, /Sync members/);
  assert.match(byId(slackChecks(slack({ snapshot: read({ emailVisibility: 'unavailable' }) })))['scope-email'].fix, /Sync members/);
  assert.match(byId(slackChecks(slack({ snapshot: read() }))).accepted.detail, /last read/);
  assert.match(connector({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' }).reason, /sync again/i);
});

test('A11: the stale-read limit has one home', () => {
  assert.equal(STALE_HOURS, 24);
});

test('no check text can contain a token', () => {
  const text = JSON.stringify([
    slackChecks(slack({ configured: false })), slackChecks(slack({ snapshot: read() })), connectorCatalog(slack({ snapshot: read() }), now)
  ]);
  assert.doesNotMatch(text, /xoxb-[A-Za-z0-9]/);
});
