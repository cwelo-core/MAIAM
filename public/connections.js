// Connections page logic with no DOM, so `npm test` can cover it. The page only renders what this returns.
// States use Corma's exact words: Connected, Invalid credentials, Needs configuration, Available, Unavailable.

export const slackErrors = {
  SLACK_AUTH_REJECTED: 'Slack rejected the connection credentials. Ask a Slack app administrator to check the authorization, then update the test token on the server and sync again.',
  SLACK_MISSING_SCOPE: 'The Slack app is missing a required permission. Ask a Slack app administrator to check users:read, then sync again.',
  SLACK_WORKSPACE_MISMATCH: 'The token belongs to a different workspace. The previous observation is kept.',
  SLACK_TOKEN_REQUIRED: 'The token on the server contains spaces or line breaks. Set it again without them, restart the server, then select Sync members.',
  SLACK_RATE_LIMITED: 'Slack is rate limiting this connection. Try again later.',
  SLACK_TIMEOUT: 'Slack did not respond in time. Try again.',
  SLACK_PROVIDER_ERROR: 'Slack could not complete the read. Check the token and its permissions.',
  SLACK_INVALID_RESPONSE: 'The Slack response could not be verified. Try again.',
  SLACK_PAGINATION_LIMIT: 'The member list could not be read completely. Try again.',
  SLACK_SYNC_FAILED: 'The member list could not be read. Try again.'
};

// The one home for these limits. The page and its tests read them here.
export const STALE_HOURS = 24;
export const PREVIEW_ACCOUNT_LIMIT = 1_000; // src/workforce-preview.js refuses larger reads; a unit test keeps the two equal

const needsConfiguration = new Set(['SLACK_MISSING_SCOPE', 'SLACK_WORKSPACE_MISMATCH', 'SLACK_TOKEN_REQUIRED']);
const failure = (error) => slackErrors[error] ?? slackErrors.SLACK_SYNC_FAILED;
const count = (number) => number.toLocaleString('en-US');
const review = { kind: 'review', label: 'Review Slack checks' };

function emailRead(snapshot) {
  if (snapshot?.emailVisibility === 'available') return 'Email addresses';
  if (snapshot?.emailVisibility === 'unavailable') return 'Email addresses: not permitted. Add users:read.email.';
  return 'Email addresses: not confirmed yet';
}

export function slackConnector(slack, now = Date.now()) {
  const { configured, snapshot, error, disconnected } = slack;
  const hours = snapshot ? (now - Date.parse(snapshot.observedAt)) / 3_600_000 : 0;
  let state;
  const reasons = [];
  if (!configured && !disconnected) {
    // Not connected yet, so Corma's definition of Available fits: the app is supported but not connected.
    state = 'Available';
    reasons.push('No token on the server. Set MAIAM_SLACK_TOKEN on the server and restart it to connect.');
  } else if (error === 'SLACK_AUTH_REJECTED') {
    state = 'Invalid credentials';
    reasons.push(failure(error));
  } else if (needsConfiguration.has(error)) {
    // Checked before the disconnected case: a reconnect that fails on setup must not look like a clean disconnect.
    state = 'Needs configuration';
    reasons.push(failure(error));
  } else if (disconnected) {
    state = 'Available';
    reasons.push(`Disconnected${slack.retired ? ` from ${slack.retired.workspace.name}` : ''}. Reconnect with the workspace ID to read again.` +
      (configured ? '' : ' The server also has no Slack token.') + (error ? ` ${failure(error)}` : ''));
  } else if (snapshot) {
    state = 'Connected';
    if (error) reasons.push(`${failure(error)} Showing the previous complete read.`);
    if (!(hours < STALE_HOURS)) reasons.push(`The last complete read is ${STALE_HOURS} hours old or older. Sync for current data.`);
    if (snapshot.emailVisibility === 'unavailable') reasons.push('MAIAM cannot read email addresses, so accounts cannot be matched to people. Add users:read.email.');
  } else if (error) {
    state = 'Needs configuration';
    reasons.push(`The first read failed. ${failure(error)}`);
  } else {
    state = 'Available';
    reasons.push('The server has a token. Run the first member read to connect.');
  }

  const failing = state === 'Invalid credentials' || state === 'Needs configuration';
  const reads = ['Members, status, account type and role', emailRead(snapshot)];
  let action = state === 'Connected' ? review : { kind: 'connect', label: 'Connect Slack' };
  let secondary = null;
  if (state === 'Invalid credentials' && configured && !disconnected) {
    action = { kind: 'retest', label: 'Retest' }; // runs the same sync as Sync members
    secondary = review;
  }
  return {
    id: 'slack', name: 'Slack', state, reason: reasons.length ? reasons.join(' ') : null, reasons,
    subtitle: snapshot?.workspace?.name ?? null, lastCollected: snapshot?.observedAt ?? null,
    reads, readChip: `${reads.length} reads`, writeChip: '0 writes', writes: 'None. MAIAM does not change Slack.',
    failing, readWarning: failing, action, secondary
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
    id, name, state: 'Unavailable', reason: 'Planned. MAIAM cannot connect this tool yet.', reasons: ['Planned. MAIAM cannot connect this tool yet.'],
    subtitle: null, lastCollected: null, reads: [`Nothing yet. Planned: ${reads}.`], readChip: '0 reads', writeChip: '0 writes', writes: 'None',
    failing: false, readWarning: false, action: null, secondary: null
  }))
];

// True when any tool needs the owner's attention, for the warning dot on the Connectors nav item.
export const needsAttention = (connectors) => connectors.some(({ failing }) => failing);

// One check per thing that can stop the first read. status: pass | fail | warn | unknown | waiting.
// Read-based checks describe the last read, not the token now on the server (the page says so beside the list).
export function slackChecks(slack) {
  const { configured, snapshot, error, disconnected } = slack;
  const waiting = (id, title, detail) => ({ id, title, status: 'waiting', detail });
  const needFirstRead = disconnected ? 'Reconnect the workspace to check this.' : 'Run the first member read.';
  const granted = Array.isArray(snapshot?.scopes) && snapshot.scopes.length ? ` Slack lists: ${snapshot.scopes.join(', ')}.` : '';
  const visibility = snapshot?.emailVisibility;
  const checks = [];

  if (!configured) {
    checks.push({
      id: 'token', title: 'Slack token on the server', status: 'fail', detail: 'The server has no Slack token.',
      fix: 'Create the Slack app with the steps above. Then set MAIAM_SLACK_TOKEN in the PowerShell window that runs MAIAM, restart it, then select Sync members. Do not paste the token into chat or into this page.'
    });
  } else if (error === 'SLACK_TOKEN_REQUIRED') {
    checks.push({
      id: 'token', title: 'Slack token on the server', status: 'fail', detail: 'The token on the server contains spaces or line breaks.',
      fix: 'Set MAIAM_SLACK_TOKEN again without spaces or line breaks, restart the server, then select Sync members. MAIAM does not trim it for you.'
    });
  } else checks.push({ id: 'token', title: 'Slack token on the server', status: 'pass', detail: 'The server has a Slack token. MAIAM never shows it.' });

  if (error === 'SLACK_AUTH_REJECTED') {
    checks.push({
      id: 'accepted', title: 'Slack accepts the token', status: 'fail', detail: 'Slack rejected the token. It may be wrong, expired or revoked.',
      fix: 'Copy the Bot User OAuth Token again from OAuth & Permissions (reinstall the app if it was revoked), set it on the server, restart, then select Sync members.'
    });
  } else if (!configured || error === 'SLACK_TOKEN_REQUIRED') checks.push(waiting('accepted', 'Slack accepts the token', 'Needs a valid token first.'));
  else if (error === 'SLACK_MISSING_SCOPE' || error === 'SLACK_WORKSPACE_MISMATCH') {
    // auth.test succeeds before users.list refuses, so a missing scope or a wrong workspace proves the token was accepted.
    checks.push({ id: 'accepted', title: 'Slack accepts the token', status: 'pass', detail: 'Slack accepted the token on the last read, then refused the next step.' });
  } else if (snapshot) checks.push({ id: 'accepted', title: 'Slack accepts the token', status: 'pass', detail: 'Slack accepted the token on the last read.' });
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
      fix: 'Under OAuth & Permissions add the Bot Token Scope users:read. Reinstall the app, set the new token on the server, restart, then select Sync members.'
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
      fix: 'Add users:read.email under Bot Token Scopes, reinstall the app, set the new token on the server, restart, then select Sync members. Until then accounts stay unmatched.'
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
        fix: 'Check that members have an email in their Slack profile, then select Sync members again.'
      });
    } else {
      checks.push({
        id: 'email-visible', title: 'Email addresses visible', status: 'unknown',
        detail: 'No account shows an email and the permission is not confirmed.', fix: 'Confirm users:read.email is granted, then select Sync members again.'
      });
    }
  }

  if (!snapshot) checks.push(waiting('preview-limit', 'Accounts within the preview limit', needFirstRead));
  else {
    const total = snapshot.accounts.length;
    const detail = `${count(total)} of ${count(PREVIEW_ACCOUNT_LIMIT)} accounts, deactivated accounts included.`;
    if (total <= PREVIEW_ACCOUNT_LIMIT) checks.push({ id: 'preview-limit', title: 'Accounts within the preview limit', status: 'pass', detail });
    else {
      checks.push({
        id: 'preview-limit', title: 'Accounts within the preview limit', status: 'fail', detail,
        fix: 'The identity preview refuses a read this large, and Slack keeps deactivated accounts in the list for good. Use a smaller test workspace, or ask for the limit to be raised.'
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
