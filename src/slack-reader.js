import { setTimeout as delay } from 'node:timers/promises';

export class SlackReadError extends Error {
  constructor(code) {
    super('Slack membership could not be read.');
    this.name = 'SlackReadError';
    this.code = code;
  }
}

const invalid = () => new SlackReadError('SLACK_INVALID_RESPONSE');
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (value) => typeof value === 'string' ? value.trim() : '';
const authenticationErrors = new Set(['invalid_auth', 'token_expired', 'token_revoked', 'not_authed', 'account_inactive']);

async function request(fetchImpl, url, method, token, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new SlackReadError('SLACK_TIMEOUT'));
      controller.abort();
    }, timeoutMs);
  });
  const operation = async () => {
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: controller.signal,
      });
    } catch {
      throw new SlackReadError('SLACK_PROVIDER_ERROR');
    }
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after');
      void response.body?.cancel().catch(() => {});
      return { retryAfter };
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw new SlackReadError('SLACK_PROVIDER_ERROR');
    }
    let body;
    try {
      body = await response.json();
    } catch {
      throw invalid();
    }
    if (!object(body) || typeof body.ok !== 'boolean') throw invalid();
    if (!body.ok) {
      if (authenticationErrors.has(body.error)) throw new SlackReadError('SLACK_AUTH_REJECTED');
      if (body.error === 'missing_scope') throw new SlackReadError('SLACK_MISSING_SCOPE');
      throw new SlackReadError('SLACK_PROVIDER_ERROR');
    }
    return { body, scopes: response.headers.get('x-oauth-scopes') };
  };
  try {
    return await Promise.race([operation(), timeout]);
  } catch (error) {
    if (error instanceof SlackReadError) throw error;
    throw invalid();
  } finally {
    clearTimeout(timer);
  }
}

// A member whose team_id names another workspace is not this workspace's own account. Slack's docs do not say whether
// users.list leaves such Slack Connect accounts out, so treat them as external instead of assuming they are excluded.
const isExternalMember = (member, workspaceId) => Boolean(member.is_external || member.is_stranger ||
  (field(member.team_id) && member.team_id.trim() !== workspaceId));

function accountType(member, isBot, workspaceId) {
  if (isBot) return 'bot';
  if (isExternalMember(member, workspaceId)) return 'external';
  if (member.is_profile_only_user) return 'profile_only';
  if (member.is_ultra_restricted) return 'single_channel_guest';
  if (member.is_restricted) return member.is_ultra_restricted === false ? 'multi_channel_guest' : 'guest';
  if (member.is_bot === false && member.is_restricted === false && member.is_ultra_restricted === false) return 'member';
  return 'unknown';
}

function workspaceRole(member) {
  if (member.is_primary_owner) return 'primary_owner';
  if (member.is_owner) return 'owner';
  if (member.is_admin) return 'admin';
  if (member.is_primary_owner === false && member.is_owner === false && member.is_admin === false) return 'member';
  return 'unknown';
}

function normalize(member, connection, workspaceId) {
  if (!object(member) || !field(member.id) || member.id.length > 200 ||
      ['deleted', 'is_bot', 'is_workflow_bot', 'is_agentforce_bot', 'is_invited_user', 'is_external', 'is_stranger', 'is_profile_only_user', 'suspended',
        'is_restricted', 'is_ultra_restricted', 'is_admin', 'is_owner', 'is_primary_owner']
        .some((name) => member[name] != null && typeof member[name] !== 'boolean') ||
      (member.profile != null && !object(member.profile))) throw invalid();
  const email = field(member.profile?.email).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw invalid();
  const isBot = member.is_bot || member.is_workflow_bot || member.is_agentforce_bot || member.id === 'USLACKBOT';
  // Only an explicit deleted: false means active. A row that omits the flag stays unknown and goes to review.
  let status = member.deleted === false ? 'active' : 'unknown';
  if (member.deleted || member.suspended) status = 'deleted';
  else if (isBot) status = 'bot';
  else if (member.is_invited_user) status = 'invited';
  else if (isExternalMember(member, workspaceId)) status = 'external';
  else if (member.is_profile_only_user) status = 'profile_only';
  const type = accountType(member, isBot, workspaceId);
  return {
    connection,
    id: member.id,
    email,
    status,
    ...(member.deleted === true ? { deactivated: true } : {}),
    accountType: type,
    workspaceRole: type === 'external' ? 'unknown' : workspaceRole(member),
    name: field(member.profile?.real_name) || field(member.real_name) || field(member.name) || member.id,
  };
}

export async function readSlackMembers({
  token, expectedWorkspaceId, fetchImpl = globalThis.fetch, timeoutMs = 10_000,
  maxPages = 100, maxRetryWaitMs = 5_000, wait = delay,
}) {
  if (typeof token !== 'string' || !token || /\s/.test(token)) {
    throw new SlackReadError('SLACK_TOKEN_REQUIRED');
  }
  let retried = false;
  const get = async (url, method) => {
    const result = await request(fetchImpl, url, method, token, timeoutMs);
    if (!('retryAfter' in result)) return result;
    const waitMs = /^\d+$/.test(result.retryAfter ?? '') ? Number(result.retryAfter) * 1000 : Infinity;
    if (retried || waitMs > maxRetryWaitMs) throw new SlackReadError('SLACK_RATE_LIMITED');
    retried = true;
    await wait(waitMs);
    const retry = await request(fetchImpl, url, method, token, timeoutMs);
    if ('retryAfter' in retry) throw new SlackReadError('SLACK_RATE_LIMITED');
    return retry;
  };

  const auth = await get(new URL('https://slack.com/api/auth.test'), 'POST');
  const id = auth.body.team_id;
  if (!field(id) || id.length > 200 || auth.body.is_enterprise_install === true) throw invalid();
  if (expectedWorkspaceId !== undefined && id !== expectedWorkspaceId) {
    throw new SlackReadError('SLACK_WORKSPACE_MISMATCH');
  }

  const workspace = { id, name: field(auth.body.team) || id };
  const connection = `slack:${id}`;
  const accounts = [];
  const accountIds = new Set();
  const cursors = new Set();
  let cursor = '';
  let scopeVisibility = auth.scopes;
  for (let page = 0; page < maxPages; page += 1) {
    const url = new URL('https://slack.com/api/users.list');
    url.searchParams.set('limit', '200');
    url.searchParams.set('team_id', id);
    if (cursor) url.searchParams.set('cursor', cursor);
    const { body, scopes } = await get(url, 'GET');
    if (!Array.isArray(body.members) ||
        (body.response_metadata != null && !object(body.response_metadata)) ||
        (body.response_metadata?.next_cursor != null && typeof body.response_metadata.next_cursor !== 'string')) throw invalid();
    if (scopes !== null) scopeVisibility = scopes;
    for (const member of body.members) {
      const account = normalize(member, connection, id);
      if (accountIds.has(account.id)) throw invalid();
      accountIds.add(account.id);
      accounts.push(account);
    }
    cursor = (body.response_metadata?.next_cursor ?? '').trim();
    if (!cursor) {
      const sawEmail = accounts.some((account) => account.email);
      const hasEmailScope = scopeVisibility?.split(',').some((scope) => scope.trim() === 'users:read.email');
      const emailVisibility = sawEmail || hasEmailScope ? 'available' : scopeVisibility === null ? 'unknown' : 'unavailable';
      // null means Slack sent no scope header, which is different from a known empty list. Scope names are not credentials.
      const scopes = scopeVisibility === null ? null :
        [...new Set(scopeVisibility.split(',').map((scope) => scope.trim()).filter(Boolean))].sort();
      return { workspace, connection, accounts, emailVisibility, scopes, observedAt: new Date().toISOString() };
    }
    if (cursors.has(cursor)) throw invalid();
    cursors.add(cursor);
  }
  throw new SlackReadError('SLACK_PAGINATION_LIMIT');
}
