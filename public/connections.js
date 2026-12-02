// Connections page logic with no DOM, so `npm test` can cover it. The page only renders what this returns.
// States use Corma's exact words: Connected, Invalid credentials, Needs configuration, Available, Unavailable.

export const slackErrors = {
  SLACK_AUTH_REJECTED: 'Slack rejected the connection credentials. Ask a Slack app administrator to check the authorization, then update the test token on the server and sync again.',
  SLACK_MISSING_SCOPE: 'The Slack app is missing a required permission. Ask a Slack app administrator to check users:read, then sync again.',
  SLACK_WORKSPACE_MISMATCH: 'The token belongs to a different workspace. The previous observation is kept.',
  SLACK_RATE_LIMITED: 'Slack is rate limiting this connection. Try again later.',
  SLACK_TIMEOUT: 'Slack did not respond in time. Try again.',
  SLACK_PROVIDER_ERROR: 'Slack could not complete the read. Check the token and its permissions.',
  SLACK_INVALID_RESPONSE: 'The Slack response could not be verified. Try again.',
  SLACK_PAGINATION_LIMIT: 'The member list could not be read completely. Try again.',
  SLACK_SYNC_FAILED: 'The member list could not be read. Try again.'
};

const STALE_HOURS = 24;
const needsConfiguration = new Set(['SLACK_MISSING_SCOPE', 'SLACK_WORKSPACE_MISMATCH']);
const failure = (error) => slackErrors[error] ?? slackErrors.SLACK_SYNC_FAILED;

function emailRead(snapshot) {
  if (snapshot?.emailVisibility === 'available') return 'Email addresses';
  if (snapshot?.emailVisibility === 'unavailable') return 'Email addresses: not permitted. Add users:read.email.';
  return 'Email addresses: not confirmed yet';
}

export function slackConnector(slack, now = Date.now()) {
  const { configured, snapshot, error, disconnected } = slack;
  const hours = snapshot ? (now - Date.parse(snapshot.observedAt)) / 3_600_000 : 0;
  let state;
  let reason = null;
  if (error === 'SLACK_AUTH_REJECTED') {
    state = 'Invalid credentials';
    reason = failure(error);
  } else if (disconnected) {
    state = 'Available';
    reason = `Disconnected${slack.retired ? ` from ${slack.retired.workspace.name}` : ''}. Reconnect with the workspace ID to read again.` +
      (configured ? '' : ' The server also has no Slack token.') + (error ? ` ${failure(error)}` : '');
  } else if (!configured) {
    state = 'Needs configuration';
    reason = 'The server has no Slack token. Set MAIAM_SLACK_TOKEN on the server and restart it.';
  } else if (needsConfiguration.has(error)) {
    state = 'Needs configuration';
    reason = failure(error);
  } else if (snapshot) {
    state = 'Connected';
    if (error) reason = `${failure(error)} Showing the previous complete read.`;
    else if (!(hours < STALE_HOURS)) reason = 'The last complete read is 24 hours old or older. Sync for current data.';
    else if (snapshot.emailVisibility === 'unavailable') reason = 'MAIAM cannot read email addresses, so accounts cannot be matched to people. Add users:read.email.';
  } else if (error) {
    state = 'Needs configuration';
    reason = `The first read failed. ${failure(error)}`;
  } else {
    state = 'Available';
    reason = 'The server has a token. Run the first member read to connect.';
  }
  return {
    id: 'slack', name: 'Slack', state, reason, lastCollected: snapshot?.observedAt ?? null,
    reads: ['Members, status, account type and role', emailRead(snapshot)],
    writes: 'None. MAIAM does not change Slack.'
  };
}

// Tools MAIAM cannot connect yet. They say so instead of offering a button that does nothing.
const planned = [
  ['google', 'Google Workspace', 'directory users and suspension status'],
  ['entra', 'Microsoft Entra ID', 'directory users and sign-in status'],
  ['okta', 'Okta', 'users and lifecycle status'],
  ['github', 'GitHub', 'organization members and outside collaborators']
];

export const connectorCatalog = (slack, now) => [
  slackConnector(slack, now),
  ...planned.map(([id, name, reads]) => ({
    id, name, state: 'Unavailable', reason: 'Planned. MAIAM cannot connect this tool yet.', lastCollected: null,
    reads: [`Nothing yet. Planned: ${reads}.`], writes: 'None'
  }))
];

// One check per thing that can stop the first read. status: pass | fail | warn | unknown | waiting.
export function slackChecks(slack) {
  const { configured, snapshot, error, disconnected } = slack;
  const waiting = (id, title, detail) => ({ id, title, status: 'waiting', detail });
  const needFirstRead = disconnected ? 'Reconnect the workspace to check this.' : 'Run the first member read.';
  const granted = Array.isArray(snapshot?.scopes) && snapshot.scopes.length ? ` Slack lists: ${snapshot.scopes.join(', ')}.` : '';
  const visibility = snapshot?.emailVisibility;
  const checks = [];

  checks.push(configured
    ? { id: 'token', title: 'Slack token on the server', status: 'pass', detail: 'The server has a Slack token. MAIAM never shows it.' }
    : {
      id: 'token', title: 'Slack token on the server', status: 'fail', detail: 'The server has no Slack token.',
      fix: 'Create the Slack app with the steps above. Then set MAIAM_SLACK_TOKEN in the PowerShell window that runs MAIAM and restart it. Do not paste the token into chat or into this page.'
    });

  if (error === 'SLACK_AUTH_REJECTED') {
    checks.push({
      id: 'accepted', title: 'Slack accepts the token', status: 'fail', detail: 'Slack rejected the token. It may be wrong, expired or revoked.',
      fix: 'Copy the Bot User OAuth Token again from OAuth & Permissions (reinstall the app if it was revoked), set it on the server and restart.'
    });
  } else if (!configured) checks.push(waiting('accepted', 'Slack accepts the token', 'Needs the token first.'));
  else if (snapshot) checks.push({ id: 'accepted', title: 'Slack accepts the token', status: 'pass', detail: 'Slack accepted the token on the last read.' });
  else checks.push(waiting('accepted', 'Slack accepts the token', needFirstRead));

  if (error === 'SLACK_WORKSPACE_MISMATCH') {
    checks.push({
      id: 'workspace', title: 'Workspace', status: 'fail',
      detail: 'This token belongs to a different Slack workspace than the one first connected.',
      fix: `Use the token for ${snapshot ? snapshot.workspace.name : 'the workspace you meant to connect'}, or disconnect and reconnect with the new workspace ID.`
    });
  } else if (snapshot) {
    checks.push({
      id: 'workspace', title: 'Workspace', status: 'pass',
      detail: `${snapshot.workspace.name} (${snapshot.workspace.id}). Check this is the workspace you meant to connect.`
    });
  } else checks.push(waiting('workspace', 'Workspace', 'Shown after the first read.'));

  if (error === 'SLACK_MISSING_SCOPE') {
    checks.push({
      id: 'scope-members', title: 'Permission users:read', status: 'fail', detail: 'Slack refused the member list because a permission is missing.',
      fix: 'Under OAuth & Permissions add the Bot Token Scope users:read. Reinstall the app, set the new token on the server and sync again.'
    });
  } else if (snapshot) {
    checks.push({ id: 'scope-members', title: 'Permission users:read', status: 'pass', detail: `Slack returned the member list.${granted}` });
  } else checks.push(waiting('scope-members', 'Permission users:read', needFirstRead));

  if (!snapshot) checks.push(waiting('scope-email', 'Permission users:read.email', needFirstRead));
  else if (visibility === 'available') {
    checks.push({ id: 'scope-email', title: 'Permission users:read.email', status: 'pass', detail: 'Slack allows email addresses for this token.' });
  } else if (visibility === 'unavailable') {
    checks.push({
      id: 'scope-email', title: 'Permission users:read.email', status: 'fail',
      detail: 'This permission is not granted, so MAIAM cannot match accounts to people by email.',
      fix: 'Add users:read.email under Bot Token Scopes, reinstall the app, set the new token on the server and sync again. Until then accounts stay unmatched.'
    });
  } else {
    checks.push({
      id: 'scope-email', title: 'Permission users:read.email', status: 'unknown', detail: 'Slack did not report which permissions were granted.',
      fix: 'Open OAuth & Permissions and check that users:read.email is listed.'
    });
  }

  if (!snapshot) checks.push(waiting('email-visible', 'Email addresses visible', needFirstRead));
  else {
    const withEmail = snapshot.accounts.filter((account) => account.email).length;
    if (visibility === 'unavailable') {
      checks.push({
        id: 'email-visible', title: 'Email addresses visible', status: 'fail', detail: 'No member emails are visible.',
        fix: 'Fix the users:read.email permission first.'
      });
    } else if (withEmail > 0) {
      checks.push({
        id: 'email-visible', title: 'Email addresses visible', status: 'pass',
        detail: `${withEmail} of ${snapshot.accounts.length} accounts show an email. Bots and guests often have none.`
      });
    } else if (visibility === 'available') {
      checks.push({
        id: 'email-visible', title: 'Email addresses visible', status: 'warn', detail: 'The permission is granted but no account shows an email.',
        fix: 'Check that members have an email in their Slack profile, then sync again.'
      });
    } else {
      checks.push({
        id: 'email-visible', title: 'Email addresses visible', status: 'unknown',
        detail: 'No account shows an email and the permission is not confirmed.', fix: 'Confirm users:read.email is granted, then sync again.'
      });
    }
  }
  return checks;
}

export function checkSummary(checks) {
  const passed = checks.filter(({ status }) => status === 'pass').length;
  const fix = checks.filter(({ status }) => status === 'fail' || status === 'warn').length;
  return `${passed} of ${checks.length} checks passed` + (fix ? `, ${fix} to fix` : '');
}
