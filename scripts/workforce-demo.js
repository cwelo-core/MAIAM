import { createMaiamServer } from '../src/server.js';
import { readSlackMembers } from '../src/slack-reader.js';

// The sample workspace runs in its own process with only local, synthetic data.
delete process.env.OPENAI_API_KEY;
delete process.env.MOLLIE_TEST_API_KEY;
delete process.env.MAIAM_OWNER_TOKEN;

const workspace = { id: 'TDEMO', name: 'Slack demo workspace (sample data)' };
// Slack always sends deleted, so the sample does too. A row without it would be read as unknown, not active.
const memberFlags = {
  deleted: false, is_bot: false, is_restricted: false, is_ultra_restricted: false,
  is_admin: false, is_owner: false, is_primary_owner: false
};
const members = [
  { ...memberFlags, id: 'U01', profile: { real_name: 'Avery Chen', email: 'avery@example.test' }, is_admin: true },
  { ...memberFlags, id: 'U02', profile: { real_name: 'Morgan Lee', email: 'morgan@example.test' } },
  { ...memberFlags, id: 'U03', profile: { real_name: 'Jordan Patel' }, is_restricted: true, is_ultra_restricted: true },
  { ...memberFlags, id: 'U04', profile: { real_name: 'Casey Rivera' }, deleted: true },
  { ...memberFlags, id: 'U05', profile: { real_name: 'Priya Shah' }, is_owner: true, is_primary_owner: true }
];

// Optional switches so a UI test can show each Connections state. All off by default.
// MAIAM_DEMO_SLACK_SCOPES=users:read   Slack grants fewer scopes and, like the real Slack, sends no emails without users:read.email.
// MAIAM_DEMO_NO_TOKEN=1                the server has no Slack token.
// MAIAM_DEMO_AUTH_REJECTED=1           Slack rejects the token after the first sample read.
const scopes = process.env.MAIAM_DEMO_SLACK_SCOPES ?? 'users:read,users:read.email';
const sendsEmail = scopes.split(',').includes('users:read.email');
let rejectToken = false;

const readFixture = (options) => readSlackMembers({
  ...options,
  fetchImpl: async (url) => {
    if (rejectToken) return Response.json({ ok: false, error: 'invalid_auth' });
    if (url.pathname === '/api/auth.test') return Response.json({ ok: true, team_id: workspace.id, team: workspace.name });
    const visible = sendsEmail ? members : members.map((member) => ({ ...member, profile: { real_name: member.profile.real_name } }));
    return Response.json({ ok: true, members: visible }, { headers: { 'x-oauth-scopes': scopes } });
  }
});

const snapshot = await readFixture({ token: 'demo-fixture' });
rejectToken = process.env.MAIAM_DEMO_AUTH_REJECTED === '1';
snapshot.observedAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
const server = createMaiamServer({
  demoSnapshot: snapshot, slackReader: readFixture, slackToken: process.env.MAIAM_DEMO_NO_TOKEN === '1' ? '' : 'demo-fixture',
  // Set MAIAM_DEMO_SYNC_MS (for example 15000) to watch the background refresh pick up the simulated removal.
  slackSyncIntervalMs: Number(process.env.MAIAM_DEMO_SYNC_MS || 0),
  simulateDemoRemoval: () => { members.find((member) => member.id === 'U02').deleted = true; }
});
const port = Number(process.env.MAIAM_DEMO_PORT || 4324);

server.listen(port, '127.0.0.1', () => {
  console.log(`MAIAM sample workspace: http://127.0.0.1:${port}/#connections`);
});
