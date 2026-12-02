import assert from 'node:assert/strict';
import test from 'node:test';
import { readSlackMembers, SlackReadError } from '../src/slack-reader.js';

const token = 'fixture-token';
const auth = () => Response.json({ ok: true, team_id: 'T123', team: 'Example Workspace' });
const page = (members, next_cursor = '', headers = {}) =>
  Response.json({ ok: true, members, response_metadata: { next_cursor } }, { headers });
const member = (id, fields = {}) => ({ id, deleted: false, ...fields });
const code = (expected) => (error) => {
  assert.ok(error instanceof SlackReadError);
  assert.equal(error.code, expected);
  assert.equal(error.message, 'Slack membership could not be read.');
  assert.equal(error.cause, undefined);
  return true;
};

test('reads two pages of members in the verified workspace', async () => {
  const responses = [
    auth(),
    page([member('U123', { profile: { real_name: 'Example User', email: 'User@EXAMPLE.NET' } })], 'a+b='),
    page([member('U456', { deleted: true }), member('U789', { is_bot: true }), member('U321', { suspended: true })]),
  ];
  const urls = [];
  const result = await readSlackMembers({
    token,
    expectedWorkspaceId: 'T123',
    fetchImpl: async (url, { method, headers, redirect }) => {
      assert.equal(url.origin, 'https://slack.com');
      assert.equal(method, urls.length ? 'GET' : 'POST');
      assert.equal(headers.Authorization, 'Bearer fixture-token');
      assert.equal(redirect, 'error');
      urls.push(url);
      return responses.shift();
    },
  });
  assert.deepEqual(urls.map((url) => url.pathname), ['/api/auth.test', '/api/users.list', '/api/users.list']);
  assert.equal(urls[2].searchParams.get('cursor'), 'a+b=');
  assert.deepEqual(result.workspace, { id: 'T123', name: 'Example Workspace' });
  assert.equal(result.connection, 'slack:T123');
  assert.deepEqual(result.accounts, [
    { connection: 'slack:T123', id: 'U123', email: 'user@example.net', status: 'active', accountType: 'unknown', workspaceRole: 'unknown', name: 'Example User' },
    { connection: 'slack:T123', id: 'U456', email: '', status: 'deleted', deactivated: true, accountType: 'unknown', workspaceRole: 'unknown', name: 'U456' },
    { connection: 'slack:T123', id: 'U789', email: '', status: 'bot', accountType: 'bot', workspaceRole: 'unknown', name: 'U789' },
    { connection: 'slack:T123', id: 'U321', email: '', status: 'deleted', accountType: 'unknown', workspaceRole: 'unknown', name: 'U321' },
  ]);
  assert.equal(result.emailVisibility, 'available');
  assert.equal(new Date(result.observedAt).toISOString(), result.observedAt);
});

test('distinguishes missing email permission from an unknown scope', async () => {
  for (const [scopes, visibility] of [
    ['users:read', 'unavailable'], [null, 'unknown'], ['users:read, users:read.email', 'available'],
  ]) {
    const headers = scopes === null ? {} : { 'x-oauth-scopes': scopes };
    const responses = [auth(), page([member('U123')], '', headers)];
    const result = await readSlackMembers({ token, fetchImpl: async () => responses.shift() });
    assert.equal(result.emailVisibility, visibility);
    assert.equal(result.accounts[0].email, '');
  }
});

test('classifies authorized app users, invitations, external users and bots separately', async () => {
  const responses = [auth(), page([
    member('opaque-user-1', { is_app_user: true }),
    member('opaque-user-2', { is_invited_user: true }),
    member('opaque-user-3', { is_external: true }),
    member('opaque-user-4', { is_workflow_bot: true }),
    { id: 'opaque-user-5' },
    member('opaque-user-6', { is_profile_only_user: true })
  ])];
  const result = await readSlackMembers({ token, fetchImpl: async () => responses.shift() });
  assert.deepEqual(result.accounts.map(({ status }) => status),
    ['active', 'invited', 'external', 'bot', 'unknown', 'profile_only']);
});

test('treats an account from another workspace as external, never as this workspace\'s member', async () => {
  const responses = [auth(), page([
    member('U1', { team_id: 'T123', is_bot: false, is_restricted: false, is_ultra_restricted: false }),
    member('U2', { team_id: 'TOTHER', is_bot: false, is_restricted: false, is_ultra_restricted: false, is_stranger: false })
  ])];
  const result = await readSlackMembers({ token, fetchImpl: async () => responses.shift() });
  assert.deepEqual(result.accounts.map(({ status, accountType }) => [status, accountType]),
    [['active', 'member'], ['external', 'external']]);
});

test('records the granted scopes, and null when Slack sends no scope header', async () => {
  for (const [header, expected] of [['users:read.email, users:read,users:read', ['users:read', 'users:read.email']], [null, null]]) {
    const headers = header === null ? {} : { 'x-oauth-scopes': header };
    const responses = [auth(), page([member('U123')], '', headers)];
    const result = await readSlackMembers({ token, fetchImpl: async () => responses.shift() });
    assert.deepEqual(result.scopes, expected);
    assert.equal(JSON.stringify(result).includes(token), false);
  }
});

test('preserves account type and workspace privilege separately from status', async () => {
  const memberFlags = { is_bot: false, is_restricted: false, is_ultra_restricted: false };
  const roleFlags = { is_admin: false, is_owner: false, is_primary_owner: false };
  const responses = [auth(), page([
    member('U1', { ...memberFlags, ...roleFlags }),
    member('U2', { is_restricted: true, is_ultra_restricted: true }),
    member('U3', { is_restricted: true, is_ultra_restricted: false }),
    member('U4', { ...memberFlags, ...roleFlags, is_admin: true }),
    member('U5', { ...memberFlags, ...roleFlags, is_admin: true, is_owner: true }),
    member('U6', { ...memberFlags, ...roleFlags, is_admin: true, is_owner: true, is_primary_owner: true }),
    member('U7', { ...memberFlags, ...roleFlags, deleted: true, is_admin: true }),
    member('U8', { is_restricted: false, is_admin: false }),
    member('U9', { is_restricted: true }),
    member('U10', { deleted: true, is_bot: true }),
    member('U11', { ...memberFlags, is_external: true, is_admin: true }),
  ])];

  const result = await readSlackMembers({ token, fetchImpl: async () => responses.shift() });
  assert.deepEqual(result.accounts.map(({ id, accountType, workspaceRole, status }) =>
    [id, accountType, workspaceRole, status]), [
      ['U1', 'member', 'member', 'active'],
      ['U2', 'single_channel_guest', 'unknown', 'active'],
      ['U3', 'multi_channel_guest', 'unknown', 'active'],
      ['U4', 'member', 'admin', 'active'],
      ['U5', 'member', 'owner', 'active'],
      ['U6', 'member', 'primary_owner', 'active'],
      ['U7', 'member', 'admin', 'deleted'],
      ['U8', 'unknown', 'unknown', 'active'],
      ['U9', 'guest', 'unknown', 'active'],
      ['U10', 'bot', 'unknown', 'deleted'],
      ['U11', 'external', 'unknown', 'external'],
    ]);
});

test('rejects a workspace mismatch before reading members', async () => {
  let requests = 0;
  await assert.rejects(readSlackMembers({
    token, expectedWorkspaceId: 'T456',
    fetchImpl: async () => { requests += 1; return auth(); },
  }), code('SLACK_WORKSPACE_MISMATCH'));
  assert.equal(requests, 1);
});

test('distinguishes known Slack credential and scope errors without exposing provider details', async () => {
  for (const [error, expected] of [
    ['token_revoked', 'SLACK_AUTH_REJECTED'],
    ['invalid_auth', 'SLACK_AUTH_REJECTED'],
    ['token_expired', 'SLACK_AUTH_REJECTED'],
    ['missing_scope', 'SLACK_MISSING_SCOPE'],
    ['__proto__', 'SLACK_PROVIDER_ERROR'],
    [token, 'SLACK_PROVIDER_ERROR'],
  ]) {
    const failed = Response.json({ ok: false, error, detail: token });
    const responses = error === 'missing_scope' ? [auth(), failed] : [failed];
    await assert.rejects(readSlackMembers({
      token, fetchImpl: async () => responses.shift()
    }), code(expected));
  }
});

test('rejects incomplete or malformed pagination with a sanitized error', async () => {
  const scenarios = [
    [Response.json({ ok: false, error: token }), 'SLACK_PROVIDER_ERROR'],
    [Response.json({ ok: true, members: [], response_metadata: { next_cursor: 1 } }), 'SLACK_INVALID_RESPONSE'],
    [page([member('U456')], 'next'), 'SLACK_INVALID_RESPONSE'],
    [page([member('U123')]), 'SLACK_INVALID_RESPONSE'],
  ];
  for (const [last, expected] of scenarios) {
    const responses = [auth(), page([member('U123')], 'next'), last];
    await assert.rejects(readSlackMembers({ token, fetchImpl: async () => responses.shift() }), code(expected));
  }
  const responses = [auth(), page([], 'next')];
  await assert.rejects(readSlackMembers({
    token, maxPages: 1, fetchImpl: async () => responses.shift(),
  }), code('SLACK_PAGINATION_LIMIT'));
});

test('accepts the documented end of pagination when the next cursor is absent or null', async () => {
  for (const response of [
    { ok: true, members: [] },
    { ok: true, members: [], response_metadata: {} },
    { ok: true, members: [], response_metadata: { next_cursor: null } },
  ]) {
    const responses = [auth(), Response.json(response)];
    const result = await readSlackMembers({ token, fetchImpl: async () => responses.shift() });
    assert.deepEqual(result.accounts, []);
  }
});

test('honors Retry-After and bounds retries across the sync', async () => {
  const limited = (seconds) => new Response(null, { status: 429, headers: { 'retry-after': seconds } });
  const events = [];
  const responses = [auth(), limited('2'), page([], 'next'), limited('1')];
  await assert.rejects(readSlackMembers({
    token,
    fetchImpl: async (url) => { events.push(url.pathname); return responses.shift(); },
    wait: async (ms) => { events.push(ms); },
  }), code('SLACK_RATE_LIMITED'));
  assert.deepEqual(events, ['/api/auth.test', '/api/users.list', 2000, '/api/users.list', '/api/users.list']);
  await assert.rejects(readSlackMembers({
    token, maxRetryWaitMs: 1000, fetchImpl: async () => limited('2'),
    wait: async () => assert.fail('Must finish without retrying.'),
  }), code('SLACK_RATE_LIMITED'));
});

test('times out while waiting for the provider response body', async () => {
  let signal;
  await assert.rejects(readSlackMembers({
    token, timeoutMs: 5,
    fetchImpl: async (_, options) => {
      signal = options.signal;
      return new Response(new ReadableStream());
    },
  }), code('SLACK_TIMEOUT'));
  assert.equal(signal.aborted, true);
});
