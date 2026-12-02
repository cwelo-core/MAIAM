import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSummary, connectorCatalog, slackChecks, slackConnector } from '../public/connections.js';

const now = Date.parse('2026-12-02T12:00:00Z');
const read = (fields = {}) => ({
  workspace: { id: 'T1', name: 'Test Slack' }, connection: 'slack:T1', observedAt: '2026-12-02T11:55:00Z',
  emailVisibility: 'available', scopes: ['users:read', 'users:read.email'],
  accounts: [{ id: 'U1', email: 'a@example.test' }, { id: 'U2', email: '' }], ...fields
});
const slack = (fields = {}) => ({ configured: true, snapshot: null, error: null, disconnected: false, ...fields });
const stateOf = (fields) => slackConnector(slack(fields), now).state;
const byId = (checks) => Object.fromEntries(checks.map((check) => [check.id, check]));

test('Slack connector uses Corma states for every situation', () => {
  assert.equal(stateOf({ configured: false }), 'Needs configuration');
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

test('every failure gives a plain reason and Connected carries none when healthy', () => {
  assert.equal(slackConnector(slack({ snapshot: read() }), now).reason, null);
  assert.match(slackConnector(slack({ snapshot: read(), error: 'SLACK_RATE_LIMITED' }), now).reason, /rate limiting.*previous complete read/);
  assert.match(slackConnector(slack({ snapshot: read({ observedAt: '2026-11-30T00:00:00Z' }) }), now).reason, /24 hours old/);
  assert.match(slackConnector(slack({ configured: false }), now).reason, /MAIAM_SLACK_TOKEN/);
  assert.match(slackConnector(slack({ snapshot: read({ emailVisibility: 'unavailable' }) }), now).reason, /users:read.email/);
  for (const state of [slack({ error: 'SLACK_AUTH_REJECTED' }), slack({ error: 'NEW_UNKNOWN_CODE' }), slack({ configured: false })]) {
    const { reason } = slackConnector(state, now);
    assert.ok(reason && !/undefined|\[object/.test(reason));
  }
});

test('last data collected and reads come only from a real read', () => {
  const none = slackConnector(slack(), now);
  assert.equal(none.lastCollected, null);
  assert.match(none.reads[1], /not confirmed yet/);
  const done = slackConnector(slack({ snapshot: read() }), now);
  assert.equal(done.lastCollected, '2026-12-02T11:55:00Z');
  assert.equal(done.reads[1], 'Email addresses');
  assert.match(slackConnector(slack({ snapshot: read({ emailVisibility: 'unavailable' }) }), now).reads[1], /not permitted/);
  assert.match(done.writes, /does not change Slack/);
});

test('tools MAIAM cannot connect are Unavailable and never claim a read', () => {
  const [first, ...others] = connectorCatalog(slack({ snapshot: read() }), now);
  assert.equal(first.id, 'slack');
  assert.ok(others.length >= 3);
  for (const connector of others) {
    assert.equal(connector.state, 'Unavailable');
    assert.equal(connector.lastCollected, null);
    assert.match(connector.reads[0], /^Nothing yet/);
  }
});

test('before any read the checks wait, except the token check', () => {
  const checks = byId(slackChecks(slack()));
  assert.equal(checks.token.status, 'pass');
  for (const id of ['accepted', 'workspace', 'scope-members', 'scope-email', 'email-visible']) assert.equal(checks[id].status, 'waiting', id);
  assert.equal(byId(slackChecks(slack({ configured: false }))).token.status, 'fail');
  assert.match(byId(slackChecks(slack({ configured: false }))).token.fix, /Do not paste the token/);
});

test('a healthy read passes every check and shows the workspace ID', () => {
  const checks = slackChecks(slack({ snapshot: read() }));
  assert.deepEqual(checks.map(({ status }) => status), ['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
  assert.match(byId(checks).workspace.detail, /Test Slack \(T1\)/);
  assert.match(byId(checks)['email-visible'].detail, /1 of 2 accounts/);
  assert.equal(checkSummary(checks), '6 of 6 checks passed');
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
  assert.equal(checkSummary(Object.values(checks)), '5 of 6 checks passed, 1 to fix');
});

test('rejected token, missing scope and wrong workspace each fail only their own check', () => {
  const rejected = byId(slackChecks(slack({ snapshot: read(), error: 'SLACK_AUTH_REJECTED' })));
  assert.equal(rejected.accepted.status, 'fail');
  assert.match(rejected.accepted.fix, /Bot User OAuth Token/);
  assert.equal(rejected.token.status, 'pass');
  const scope = byId(slackChecks(slack({ error: 'SLACK_MISSING_SCOPE' })));
  assert.equal(scope['scope-members'].status, 'fail');
  assert.match(scope['scope-members'].fix, /users:read/);
  assert.equal(scope.accepted.status, 'waiting');
  const mismatch = byId(slackChecks(slack({ snapshot: read(), error: 'SLACK_WORKSPACE_MISMATCH' })));
  assert.equal(mismatch.workspace.status, 'fail');
  assert.match(mismatch.workspace.fix, /Test Slack/);
});

test('no check text can contain a token', () => {
  const text = JSON.stringify([
    slackChecks(slack({ configured: false })), slackChecks(slack({ snapshot: read() })), connectorCatalog(slack({ snapshot: read() }), now)
  ]);
  assert.doesNotMatch(text, /xoxb-[A-Za-z0-9]/);
});
