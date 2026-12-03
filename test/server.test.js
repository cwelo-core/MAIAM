import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { createMaiamServer } from '../src/server.js';
import { SqlitePersistence } from '../src/persistence.js';
import { SlackReadError } from '../src/slack-reader.js';

delete process.env.OPENAI_API_KEY; // tests never make paid calls
delete process.env.MOLLIE_TEST_API_KEY;

async function withMaiam(run, options = {}) {
  let seeded;
  const server = createMaiamServer({ slackToken: '', ...options, onSeed: (value) => { seeded = value; }, ownerToken: 'test-owner-token' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/`)).headers.get('set-cookie'), null, 'loading the page never grants a session');
  assert.equal((await fetch(`${base}/login?token=guess`, { redirect: 'manual' })).status, 401);
  const ownerCookie = (await fetch(`${base}/login?token=test-owner-token`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  const call = async (method, path, { body, key, owner, headers: extra } = {}) => {
    const headers = { 'content-type': 'application/json', ...extra };
    if (key) headers.authorization = `Bearer ${key}`;
    if (owner) headers.cookie = ownerCookie;
    const response = await fetch(base + path, { body: body && JSON.stringify(body), headers, method });
    return { body: await response.json(), status: response.status, headers: response.headers };
  };
  const agent = (method, path, body) => call(method, path, { body, key: seeded.apiKey });
  const owner = (method, path, body) => call(method, path, { body, owner: true });
  const types = async () => (await owner('GET', '/api/state')).body.ledger.events.map((e) => e.type).reverse();
  try {
    await run({ agent, call, owner, types, base });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const email = { tool: 'email.send', args: { to: 'customer@example.com', subject: 'Your refund' } };
const refundPolicy = [
  { id: 'refund-over-1000-block', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 1000 }], decision: 'block', reason: 'Over EUR 1,000 is blocked.' },
  { id: 'refund-over-100-approval', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>', value: 100 }], decision: 'approval_required', reason: 'Over EUR 100 needs approval.' },
  { id: 'refund-up-to-100-allow', agentIds: ['*'], tools: ['payments.refund'], arguments: [{ field: 'amountEur', operator: '>=', value: 0 }, { field: 'amountEur', operator: '<=', value: 100 }], decision: 'allow', reason: 'Up to EUR 100 is pre-authorised.' }
];

test('local workforce stores isolate overlapping accounts, tasks and exports', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-workforce-workspaces-'));
  const connection = 'slack:TSHARED';
  const accountId = 'U1';
  const scope = { connection, accountId };
  const tasksPath = '/api/workforce/tasks';
  const evidencePath = `${tasksPath}/evidence?${new URLSearchParams(scope)}`;
  const options = (id) => ({
    workforceWorkspace: { id, databasePath: join(directory, `${id}.sqlite`) },
    slackToken: 'fixture',
    slackReader: async () => ({
      workspace: { id: 'TSHARED', name: `Slack fixture ${id}` }, connection,
      observedAt: new Date().toISOString(), emailVisibility: 'available',
      accounts: [{ connection, id: accountId, email: 'person@example.test', status: 'active', accountType: 'member', workspaceRole: 'member' }]
    })
  });
  const openTask = async (owner, read) => {
    const preview = await owner('POST', '/api/workforce/preview', {
      slackPreviewRef: read.body.previewRef,
      people: [{ id: 'hr-1', email: 'person@example.test', employmentStatus: 'leaver' }]
    });
    assert.equal(preview.status, 200);
    const linked = await owner('POST', '/api/workforce/links/confirm', { proposal: preview.body.accounts[0].linkProposal });
    assert.equal(linked.status, 200);
    const opened = await owner('POST', tasksPath, { proposal: linked.body.offboardingProposal });
    assert.equal(opened.status, 200);
    return opened.body.task;
  };
  try {
    const alpha = options('alpha');
    const startupAlpha = { ...alpha, workforceWorkspace: { ...alpha.workforceWorkspace } };
    const beta = options('beta');
    const legacy = new SqlitePersistence(join(directory, 'legacy.sqlite'));
    legacy.close();
    assert.throws(() => createMaiamServer({ workforceWorkspace: alpha.workforceWorkspace, ownerToken: '' }), /nonempty local owner/);
    assert.throws(() => createMaiamServer({ workforceWorkspace: { id: 'beta' } }), /database path/);
    assert.throws(() => new SqlitePersistence(join(directory, 'legacy.sqlite'), { workforceWorkspaceId: 'alpha' }), /empty file/);
    await withMaiam(async ({ owner: alphaOwner, base: alphaBase }) => {
      const alphaRead = await alphaOwner('POST', '/api/workforce/slack/sync');
      const alphaTask = await openTask(alphaOwner, alphaRead);
      startupAlpha.workforceWorkspace.id = 'changed';
      const alphaCookie = (await fetch(`${alphaBase}/login?token=test-owner-token`, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
      await withMaiam(async ({ owner: betaOwner, base: betaBase }) => {
        assert.equal((await fetch(`${betaBase}${tasksPath}`, { headers: { cookie: alphaCookie } })).status, 401);
        assert.equal((await betaOwner('GET', '/api/workforce/slack?workspace=alpha')).body.snapshot, null);
        assert.deepEqual((await betaOwner('GET', `${tasksPath}?workspace=alpha`)).body.tasks, []);
        assert.equal((await betaOwner('GET', evidencePath)).status, 404);
        assert.equal((await betaOwner('POST', `${tasksPath}/attest`, scope)).status, 404);
        const betaRead = await betaOwner('POST', '/api/workforce/slack/sync');
        assert.equal(betaRead.status, 200);
        const foreignPreview = await betaOwner('POST', '/api/workforce/preview', {
          slackPreviewRef: alphaRead.body.previewRef, people: []
        });
        assert.equal(foreignPreview.status, 409);
        const betaTask = await openTask(betaOwner, betaRead);
        assert.equal(betaTask.personId, alphaTask.personId);
        assert.equal(betaTask.accountId, alphaTask.accountId);
        assert.equal((await betaOwner('POST', `${tasksPath}/attest`, scope)).status, 200);
        const alphaReport = (await alphaOwner('GET', evidencePath)).body;
        const betaReport = (await betaOwner('GET', evidencePath)).body;
        assert.equal(alphaReport.scope.maiamWorkspaceId, 'alpha');
        assert.equal(betaReport.scope.maiamWorkspaceId, 'beta');
        assert.equal(alphaReport.ownerConfirmation, null);
        assert.equal(betaReport.ownerConfirmation.confirmedBy, 'workspace_owner');
        assert.equal((await alphaOwner('GET', '/api/workforce/slack')).body.snapshot.workspace.name, 'Slack fixture alpha');
        assert.equal((await betaOwner('GET', '/api/workforce/slack')).body.snapshot.workspace.name, 'Slack fixture beta');
      }, beta);
    }, startupAlpha);
    assert.throws(() => new SqlitePersistence(alpha.workforceWorkspace.databasePath), /dedicated/);
    assert.throws(() => createMaiamServer({ workforceWorkspace: { ...alpha.workforceWorkspace, id: 'beta' } }), /different workspace/);
    const database = new DatabaseSync(alpha.workforceWorkspace.databasePath, { readOnly: true });
    try {
      assert.equal(database.prepare("SELECT name FROM sqlite_schema WHERE name = 'agents'").get(), undefined);
    } finally {
      database.close();
    }
    await withMaiam(async ({ owner }) => {
      const report = await owner('GET', evidencePath);
      assert.equal(report.status, 200);
      assert.equal(report.body.scope.maiamWorkspaceId, 'alpha');
      assert.equal(report.body.ownerConfirmation, null);
    }, alpha);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('the local demo opens with sample data and its own session cookie', async () => {
  const snapshot = {
    workspace: { id: 'TDEMO', name: 'Sample workspace' }, connection: 'slack:TDEMO',
    observedAt: new Date().toISOString(), emailVisibility: 'available',
    accounts: [{ connection: 'slack:TDEMO', id: 'UDEMO', email: 'sample@example.test',
      status: 'active', accountType: 'member', workspaceRole: 'member' }]
  };
  const demoOptions = { demoSnapshot: snapshot, slackReader: async () => snapshot, slackToken: 'fixture' };
  let simulated = 0;
  demoOptions.simulateDemoRemoval = () => { simulated += 1; };
  assert.throws(() => createMaiamServer({ demoSnapshot: snapshot }), /simulated integrations/);
  const server = createMaiamServer(demoOptions);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const path = base + '/api/workforce/slack';
  try {
    assert.equal((await fetch(path)).status, 401);
    const page = await fetch(base + '/');
    const cookie = page.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^maiam_demo_session=/);
    assert.match(page.headers.get('cache-control'), /no-store/);
    assert.equal((await fetch(path, { headers: { cookie: cookie.replace('maiam_demo_session', 'maiam_session') } })).status, 401);
    const response = await fetch(path, { headers: { cookie } });
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.deepEqual(state.snapshot, snapshot);
    assert.equal(state.demoRemovalAvailable, true);
    const post = async (path, body) => {
      const result = await fetch(`${base}/api/workforce/${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body)
      });
      assert.equal(result.status, 200);
      return result.json();
    };
    const preview = await post('preview', {
      slackPreviewRef: state.previewRef,
      people: [{ id: 'sample-person', email: 'sample@example.test', employmentStatus: 'leaver' }]
    });
    const confirmed = await post('links/confirm', { proposal: preview.accounts[0].linkProposal });
    await post('tasks', { proposal: confirmed.offboardingProposal });
    const evidenceUrl = `${base}/api/workforce/tasks/evidence?connection=slack%3ATDEMO&accountId=UDEMO`;
    assert.equal((await fetch(evidenceUrl)).status, 401);
    const downloaded = await fetch(evidenceUrl, { headers: { cookie } });
    assert.equal(downloaded.status, 200);
    assert.equal((await downloaded.json()).source, 'sample');

    const action = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
    assert.equal((await fetch(`${path}/demo-removal`, action)).status, 401);
    assert.equal(simulated, 0);
    assert.equal((await fetch(`${path}/demo-removal`, { ...action, headers: { ...action.headers, cookie } })).status, 200);
    assert.equal(simulated, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the owner can preview workforce mapping without approving, saving, or changing access', async () => {
  await withMaiam(async ({ agent, call, owner, types, base }) => {
    const input = {
      dateFormat: 'dmy',
      hrFields: { department: 'dept' },
      departmentAliases: { 'S-EMEA': 'Sales EMEA', sales_emea: 'Sales EMEA' },
      people: [
        { id: 'p1', fullName: 'Alex', email: 'alex@example.test', dept: 'S-EMEA' },
        { id: 'p2', firstName: 'Avery', lastName: 'Chen', email: 'avery@example.test', aliases: ['old@example.test', 'shared@example.test'], dept: 'S-EMEA', startDate: '29/02/2024', managerEmail: 'alex@example.test' },
        { id: 'p3', email: 'shared@example.test', startDate: '29/02/2025', managerId: 'p1', managerEmail: 'avery@example.test' }
      ],
      accounts: [
        { connection: 'slack-a', id: 'U1', email: 'OLD@example.test', department: 'Operations' },
        { connection: 'slack-a', id: 'U2', email: 'shared@example.test' },
        { connection: 'slack-b', id: 'U1', email: 'alex@example.test', department: 'sales_emea' },
        { connection: 'slack-b', id: 'U2' }
      ]
    };
    const path = '/api/workforce/preview';
    assert.match(await (await fetch(`${base}/`)).text(), /id="workforce-form"/);
    assert.equal((await owner('POST', '/api/workforce/slack/demo-removal', {})).status, 404);
    assert.equal((await call('POST', path, { body: input })).status, 401);
    assert.equal((await agent('POST', path, input)).status, 401);
    const auditBefore = await types();
    const { status, body } = await owner('POST', path, input);
    assert.equal(status, 200);
    const [, avery, other] = body.people;
    assert.equal(avery.name, 'Avery Chen');
    assert.deepEqual(avery.department, { raw: 'S-EMEA', value: 'Sales EMEA', source: 'HR roster', field: 'dept' });
    assert.equal(avery.startDate.value, '2024-02-29');
    assert.equal(avery.manager.id, 'p1');
    assert.equal(other.startDate.value, null);
    assert.equal(other.manager, null);
    assert.deepEqual(other.issues, ['Start date is invalid for the selected format.', 'Manager references need review.']);
    const [alias, collision, primary, missingEmail] = body.accounts;
    assert.equal(alias.status, 'needs_review');
    assert.equal(alias.evidence, 'Roster alias');
    assert.deepEqual(alias.candidates, [{ id: 'p2', name: 'Avery Chen' }]);
    // Accounts with no status count as possible matches, so two of them for one person are a conflict.
    assert.deepEqual(alias.issues, ['App department disagrees with the HR roster.',
      'More than one active account in this connection may belong to this person.']);
    assert.equal(collision.status, 'needs_review');
    assert.equal(collision.evidence, null);
    assert.deepEqual(collision.candidates.map((person) => person.id), ['p2', 'p3']);
    assert.equal(primary.status, 'suggested');
    assert.equal(primary.evidence, 'Primary email');
    assert.deepEqual(primary.issues, []);
    assert.equal(missingEmail.status, 'needs_review');
    assert.deepEqual(missingEmail.candidates, []);
    assert.deepEqual(await types(), auditBefore);

    const duplicate = { ...input, accounts: [input.accounts[0], input.accounts[0]] };
    assert.equal((await owner('POST', path, duplicate)).status, 400);
    assert.equal((await owner('POST', path, { ...input, accounts: [null] })).status, 400);
    assert.equal((await owner('POST', path, { ...input, hrFields: { unsupported: 'dept' } })).status, 400);
  });
});

test('the workforce preview flags a departed person only against an active supplied account', async () => {
  await withMaiam(async ({ owner, types }) => {
    const before = await types();
    const response = await owner('POST', '/api/workforce/preview', {
      hrFields: { employmentStatus: 'hrStatus', endDate: 'terminationDate' },
      people: [
        { id: 'left', email: 'left@example.test', hrStatus: 'Terminated', terminationDate: '2024-01-01' },
        { id: 'future', email: 'future@example.test', hrStatus: 'leaver', terminationDate: '2999-12-31' },
        { id: 'invalid', email: 'invalid@example.test', hrStatus: 'leaver', terminationDate: '2025-02-29' },
        { id: 'unknown', email: 'unknown@example.test', hrStatus: 'custom' }
      ],
      accounts: [
        { connection: 'example', id: 'U1', email: 'left@example.test', status: 'active' },
        { connection: 'example', id: 'U2', email: 'left@example.test', status: 'deleted' },
        { connection: 'example', id: 'U3', email: 'future@example.test', status: 'active' },
        { connection: 'example', id: 'U4', email: 'invalid@example.test', status: 'active' },
        { connection: 'example', id: 'U5', email: 'unknown@example.test', status: 'active' }
      ]
    });
    assert.equal(response.status, 200);
    const { people, accounts } = response.body;
    assert.deepEqual(people[0].employmentStatus, { raw: 'Terminated', value: 'leaver', field: 'hrStatus' });
    assert.equal(people[0].endDate.value, '2024-01-01');
    assert.equal(people[2].endDate.value, null);
    assert.deepEqual(people[2].issues, ['End date is invalid for the selected format.']);
    assert.equal(people[3].employmentStatus.value, 'unknown');
    assert.deepEqual(people[3].issues, ['Employment status is not recognized.']);
    assert.deepEqual(accounts[0].issues, ['The roster marks this person as departed and the supplied account is marked active.']);
    assert.deepEqual(accounts[1].issues, ['This account is suspended or removed, and the app has not confirmed deactivation. It needs separate review.']);
    assert.ok(accounts.slice(2).every((account) => account.issues.length === 0));
    assert.deepEqual(await types(), before);
  });
});

test('the workforce preview says deactivated only when the record confirms it, and treats unknown status like active for matching', async () => {
  await withMaiam(async ({ owner }) => {
    const response = await owner('POST', '/api/workforce/preview', {
      people: [
        { id: 'a', email: 'a@example.test', employmentStatus: 'leaver', endDate: '2024-01-01' },
        { id: 'b', email: 'b@example.test' }
      ],
      accounts: [
        { connection: 'example', id: 'U1', email: 'a@example.test', status: 'deleted', deactivated: true },
        { connection: 'example', id: 'U2', email: 'a@example.test' },
        { connection: 'example', id: 'U3', email: 'b@example.test' },
        { connection: 'example', id: 'U4', email: 'b@example.test' }
      ]
    });
    assert.equal(response.status, 200);
    const [confirmed, noStatus, firstB, secondB] = response.body.accounts;
    assert.deepEqual(confirmed.issues, ['This account is deactivated and needs separate review.']);
    // An account with no status is matched, but a departure is reported only for an account known to be active.
    assert.equal(noStatus.status, 'suggested');
    assert.deepEqual(noStatus.issues, []);
    assert.equal(noStatus.departure, undefined);
    // Two accounts of unknown status for one person are a conflict, the same as two active ones.
    for (const account of [firstB, secondB]) {
      assert.equal(account.status, 'needs_review');
      assert.ok(account.issues.some((issue) => /More than one active account/.test(issue)));
    }
  });
});

test('the owner previews the exact fresh Slack read from storage alongside supplied accounts', async () => {
  const slackPath = '/api/workforce/slack';
  const previewPath = '/api/workforce/preview';
  const connection = 'slack:T1';
  const observedAt = new Date().toISOString();
  const member = (id, email = '') => ({ connection, id, email, status: 'active' });
  let snapshot = {
    connection, workspace: { id: 'T1', name: 'Fixture workspace' }, observedAt, emailVisibility: 'available',
    accounts: [member('U1', 'left@example.test'), member('U2', 'other@example.test'), member('U3', 'old@example.test'),
      ...Array.from({ length: 210 }, (_, index) => member(`X${index}`))]
  };
  let fail = false;
  await withMaiam(async ({ owner, agent, types }) => {
    const before = await types();
    const sync = await owner('POST', `${slackPath}/sync`);
    assert.equal(sync.status, 200);
    const { previewRef } = sync.body;
    assert.match(previewRef, /^[a-f0-9]{64}$/);
    const input = {
      slackPreviewRef: previewRef,
      people: [
        { id: 'left', email: 'left@example.test', employmentStatus: 'leaver', endDate: '2024-01-01' },
        { id: 'other', email: 'other@example.test', aliases: ['old@example.test'] },
        { id: 'shared', email: 'old@example.test' }
      ],
      accounts: [{ ...member('U1', 'forged@example.test'), status: 'deleted' }, { connection: 'another app', id: 'U1', source: 'slack' }]
    };
    assert.equal((await agent('POST', previewPath, input)).status, 401);
    const preview = await owner('POST', previewPath, input);
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body.slackRead, { workspace: snapshot.workspace, observedAt });
    assert.equal(preview.body.accounts.length, 214);
    const [supplied, leaver, ...remaining] = preview.body.accounts;
    assert.equal(supplied.source, 'supplied');
    assert.equal(leaver.email, 'left@example.test');
    assert.equal(leaver.source, 'slack');
    assert.equal(leaver.accountStatus, 'active');
    assert.match(leaver.issues[0], /departed and Slack observed this account as active/);
    for (const account of remaining.slice(0, 2)) {
      assert.equal(account.status, 'needs_review');
      assert.equal(account.candidates[0].id, 'other');
      assert.ok(account.issues.some((issue) => /More than one active account/.test(issue)));
    }
    assert.equal((await owner('POST', previewPath, { ...input, slackPreviewRef: 'invalid' })).status, 400);

    snapshot = { ...snapshot, accounts: [{ ...snapshot.accounts[0], status: 'deleted' }] };
    const updated = await owner('POST', `${slackPath}/sync`);
    assert.notEqual(updated.body.previewRef, previewRef, 'changed contents invalidate selection even with the same timestamp');
    assert.equal((await owner('POST', previewPath, input)).status, 409);
    const nextInput = { ...input, slackPreviewRef: updated.body.previewRef };
    const reread = await owner('POST', previewPath, nextInput);
    assert.equal(reread.body.accounts[1].accountStatus, 'deleted');
    fail = true;
    const failed = await owner('POST', `${slackPath}/sync`);
    assert.equal(failed.status, 502);
    assert.equal(failed.body.previewRef, null);
    assert.equal((await owner('POST', previewPath, nextInput)).status, 409);

    fail = false;
    const recent = snapshot;
    snapshot = { ...snapshot, accounts: Array.from({ length: 1_001 }, (_, index) => member(`L${index}`)) };
    const large = await owner('POST', `${slackPath}/sync`);
    const tooLarge = await owner('POST', previewPath, { ...input, slackPreviewRef: large.body.previewRef });
    assert.equal(tooLarge.status, 400);
    assert.match(tooLarge.body.error, /up to 1,000 accounts/);
    snapshot = { ...recent, observedAt: '2000-01-01T00:00:00.000Z' };
    const stale = await owner('POST', `${slackPath}/sync`);
    assert.equal(stale.body.previewRef, null);
    assert.equal((await owner('POST', previewPath, nextInput)).status, 409);
    snapshot = { ...snapshot, observedAt };
    const refreshed = await owner('POST', `${slackPath}/sync`);
    assert.match(refreshed.body.previewRef, /^[a-f0-9]{64}$/);
    assert.equal((await owner('POST', `${slackPath}/disconnect`)).status, 200);
    assert.equal((await owner('POST', previewPath, { ...input, slackPreviewRef: refreshed.body.previewRef })).status, 409);
    assert.deepEqual(await types(), before);
  }, {
    persistence: new SqlitePersistence(':memory:'), slackToken: 'fixture',
    slackReader: async () => {
      if (fail) throw new SlackReadError('SLACK_AUTH_REJECTED');
      return snapshot;
    }
  });
});

test('owner confirmation persists a fresh regular Slack member link without accepting altered or competing proposals', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-workforce-link-'));
  const databasePath = join(directory, 'state.sqlite');
  const slackPath = '/api/workforce/slack';
  const previewPath = '/api/workforce/preview';
  const confirmPath = '/api/workforce/links/confirm';
  const tasksPath = '/api/workforce/tasks';
  const connection = 'slack:T1';
  const member = { connection, id: 'U1', email: 'person@example.test', status: 'active', accountType: 'member', workspaceRole: 'member' };
  const snapshot = {
    connection, workspace: { id: 'T1', name: 'Test Slack' }, observedAt: new Date().toISOString(), emailVisibility: 'available',
    accounts: [member, { ...member, id: 'U2', email: 'owner@example.test', workspaceRole: 'primary_owner' }]
  };
  const options = { databasePath, slackReader: async () => snapshot, slackToken: 'fixture' };
  let saved;
  let savedTask;
  let earlierProposal;
  let input;
  try {
    await withMaiam(async ({ owner, call, agent, types }) => {
      const synced = await owner('POST', `${slackPath}/sync`);
      assert.equal(synced.status, 200);
      input = { slackPreviewRef: synced.body.previewRef, people: [
        { id: 'person-1', email: member.email }, { id: 'owner', email: 'owner@example.test' }
      ] };
      const first = await owner('POST', previewPath, input);
      assert.equal(first.status, 200);
      earlierProposal = first.body.accounts[0].linkProposal;
      assert.equal(typeof earlierProposal, 'string');
      assert.equal(first.body.accounts[1].linkProposal, undefined);
      const manual = await owner('POST', previewPath, { people: input.people, accounts: [member] });
      assert.equal(manual.body.accounts[0].linkProposal, undefined);
      const alternate = await owner('POST', previewPath, { ...input, people: [{ id: 'person-2', email: member.email }] });
      const competingProposal = alternate.body.accounts[0].linkProposal;
      assert.equal(typeof competingProposal, 'string');
      const payload = { proposal: earlierProposal };
      assert.equal((await call('POST', confirmPath, { body: payload })).status, 401);
      assert.equal((await agent('POST', confirmPath, payload)).status, 401);
      assert.equal((await owner('POST', confirmPath, { proposal: `A${earlierProposal}` })).status, 409);
      assert.equal((await owner('POST', confirmPath, { proposal: `${earlierProposal.split('.')[0]}.${'é'.repeat(43)}` })).status, 409);
      const before = await types();
      const confirmation = await owner('POST', confirmPath, payload);
      assert.equal(confirmation.status, 200);
      saved = confirmation.body.link;
      assert.equal(saved.personId, 'person-1');
      assert.equal(saved.accountId, 'U1');
      assert.equal(saved.workspaceId, 'T1');
      assert.equal(saved.reviewerId, 'workspace_owner');
      assert.equal(saved.observedAt, snapshot.observedAt);
      assert.equal(saved.evidence, 'Primary email');
      assert.match(saved.mappingVersion, /^[a-f0-9]{64}$/);
      assert.deepEqual((await owner('POST', confirmPath, payload)).body.link, saved);
      assert.equal((await owner('POST', confirmPath, { proposal: competingProposal })).status, 409);
      assert.equal(confirmation.body.offboardingProposal, null, 'an ordinary link does not establish departure');
      assert.equal((await owner('POST', tasksPath, payload)).status, 409, 'link proof cannot open a task');
      const reusedId = await owner('POST', previewPath, { ...input, people: [{
        ...input.people[0], email: 'different@example.test', aliases: [member.email], employmentStatus: 'leaver'
      }] });
      assert.equal(reusedId.body.accounts[0].offboardingProposal, null, 'a reused roster ID with another primary email needs review');
      const departed = await owner('POST', previewPath, { ...input, people: [
        { ...input.people[0], employmentStatus: 'leaver', endDate: '2024-01-01' }, input.people[1]
      ] });
      const taskPayload = { proposal: departed.body.accounts[0].offboardingProposal };
      assert.equal(typeof taskPayload.proposal, 'string');
      assert.equal((await call('GET', tasksPath)).status, 401);
      assert.equal((await agent('POST', tasksPath, taskPayload)).status, 401);
      assert.equal((await owner('POST', confirmPath, taskPayload)).status, 409, 'task proof cannot confirm a link');
      const opened = await owner('POST', tasksPath, taskPayload);
      assert.equal(opened.status, 200);
      savedTask = opened.body.task;
      assert.equal(savedTask.personId, saved.personId);
      assert.equal(savedTask.accountId, saved.accountId);
      assert.equal(savedTask.assigneeId, 'workspace_owner');
      assert.equal(savedTask.status, 'awaiting_removal');
      assert.deepEqual((await owner('POST', tasksPath, taskPayload)).body.task, savedTask);
      assert.deepEqual((await owner('GET', tasksPath)).body.tasks, [savedTask]);
      assert.deepEqual(await types(), before);
    }, options);
    await withMaiam(async ({ owner }) => {
      const restored = await owner('POST', previewPath, input);
      assert.deepEqual(restored.body.accounts[0].savedLink, saved);
      assert.deepEqual((await owner('GET', tasksPath)).body.tasks, [savedTask]);
      assert.equal(restored.body.accounts[0].linkProposal, undefined);
      assert.equal((await owner('POST', confirmPath, { proposal: earlierProposal })).status, 409);
      snapshot.accounts.push({ ...member, id: 'U3', email: 'fresh@example.test' });
      const sync = await owner('POST', `${slackPath}/sync`);
      const preview = await owner('POST', previewPath, {
        slackPreviewRef: sync.body.previewRef, people: [{ id: 'fresh', email: 'fresh@example.test' }]
      });
      const { linkProposal } = preview.body.accounts.find((account) => account.id === 'U3');
      assert.equal(typeof linkProposal, 'string');
      const secondSync = await owner('POST', `${slackPath}/sync`);
      assert.notEqual(secondSync.body.previewRef, sync.body.previewRef);
      assert.equal((await owner('POST', confirmPath, { proposal: linkProposal })).status, 409);
      const freshPreview = await owner('POST', previewPath, {
        slackPreviewRef: secondSync.body.previewRef, people: [{ id: 'fresh', email: 'fresh@example.test' }]
      });
      assert.equal((await owner('POST', `${slackPath}/disconnect`)).status, 200);
      assert.equal((await owner('POST', confirmPath, { proposal: freshPreview.body.accounts.find((account) => account.id === 'U3').linkProposal })).status, 409);
      assert.deepEqual((await owner('GET', tasksPath)).body.tasks, [savedTask]);
    }, options);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('offboarding readback verifies only a recent complete Slack read of the exact task account', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-offboarding-readback-'));
  const databasePath = join(directory, 'state.sqlite');
  const slackPath = '/api/workforce/slack';
  const tasksPath = '/api/workforce/tasks';
  const readbackPath = `${tasksPath}/readback`;
  const attestPath = `${tasksPath}/attest`;
  const scope = { connection: 'slack:T1', accountId: 'U1' };
  const evidencePath = (target = scope) => `${tasksPath}/evidence?${new URLSearchParams(target)}`;
  const member = {
    connection: scope.connection, id: scope.accountId, email: 'person@example.test',
    name: 'Private Slack Name', status: 'active', accountType: 'member', workspaceRole: 'member'
  };
  const deactivated = { ...member, status: 'deleted', deactivated: true };
  let workspaceId = 'T1';
  let accounts = [member];
  let errorCode;
  let observedAt;
  let beforeRead;
  let reads = 0;
  const options = { databasePath, slackToken: 'fixture', slackReader: async ({ expectedWorkspaceId }) => {
    reads += 1;
    await beforeRead?.();
    if (errorCode) throw new SlackReadError(errorCode);
    if (expectedWorkspaceId && expectedWorkspaceId !== workspaceId) throw new SlackReadError('SLACK_WORKSPACE_MISMATCH');
    return { connection: `slack:${workspaceId}`, workspace: { id: workspaceId, name: 'Test Slack' },
      observedAt: observedAt ?? new Date().toISOString(), accounts, emailVisibility: 'available' };
  } };
  let savedTask;
  let savedLink;
  try {
    const persistence = new SqlitePersistence(databasePath);
    await withMaiam(async ({ owner, agent, call }) => {
      const sync = () => owner('POST', `${slackPath}/sync`);
      const check = async (status, reason) => {
        const previousReads = reads;
        const result = await owner('POST', readbackPath, scope);
        assert.equal(result.status, 200);
        assert.equal(result.body.task.readback.status, status);
        assert.equal(result.body.task.readback.reason, reason);
        assert.equal(reads, previousReads, 'a task checks storage without contacting Slack');
        return result.body.task;
      };
      const original = await sync();
      const preview = await owner('POST', '/api/workforce/preview', {
        slackPreviewRef: original.body.previewRef,
        people: [{ id: member.email, email: member.email, fullName: 'Private Roster Name',
          department: 'Private Roster Department', employmentStatus: 'leaver', endDate: '2020-01-01' }]
      });
      const confirmed = await owner('POST', '/api/workforce/links/confirm', { proposal: preview.body.accounts[0].linkProposal });
      savedLink = confirmed.body.link;
      const opened = await owner('POST', tasksPath, { proposal: confirmed.body.offboardingProposal });
      assert.equal(opened.status, 200);
      assert.equal(opened.body.task.status, 'awaiting_removal');
      const retried = await owner('POST', tasksPath, { proposal: confirmed.body.offboardingProposal });
      assert.equal(retried.status, 200);
      assert.deepEqual(retried.body.task, opened.body.task, 'a retry returns the existing task');
      assert.equal((await call('POST', readbackPath, { body: scope })).status, 401);
      assert.equal((await agent('POST', readbackPath, scope)).status, 401);
      assert.equal((await agent('POST', attestPath, scope)).status, 401);
      assert.equal((await owner('POST', readbackPath, { ...scope, accountId: 'U2' })).status, 404);
      assert.equal((await owner('POST', readbackPath, { ...scope, readback: { status: 'provider_verified' } })).status, 400);
      assert.equal((await call('GET', evidencePath())).status, 401);
      assert.equal((await agent('GET', evidencePath())).status, 401);
      assert.equal((await owner('GET', evidencePath({ ...scope, accountId: 'U2' }))).status, 404);
      assert.equal((await owner('GET', evidencePath({ ...scope, connection: 'slack:T2' }))).status, 404);
      assert.equal((await owner('GET', `${evidencePath()}&accountId=U2`)).status, 400);
      const pending = await owner('GET', evidencePath());
      assert.equal(pending.status, 200);
      assert.deepEqual(pending.body.resolution, { status: 'awaiting_removal', unresolved: true, reason: 'awaiting_removal' });
      assert.equal(pending.body.ownerConfirmation, null);
      assert.equal(pending.body.latestProviderReadback, null);
      // Opening the task is itself an audit event, saved with the task, with a stable correlation ID.
      assert.deepEqual(pending.body.events, [{
        type: 'task_opened', correlationId: pending.body.events[0].correlationId, openedBy: opened.body.task.openedBy,
        assigneeId: opened.body.task.assigneeId, openedAt: opened.body.task.openedAt, readRef: opened.body.task.readRef
      }]);
      assert.match(pending.body.events[0].correlationId, /^[a-f0-9]{64}$/);

      const openingRead = await check('unavailable', 'sync_before_task');
      assert.equal(openingRead.status, 'awaiting_removal');
      const attestation = await owner('POST', attestPath, scope);
      assert.equal(attestation.status, 200);
      assert.equal(attestation.body.task.status, 'awaiting_verification');
      assert.equal(attestation.body.task.ownerAttestation.confirmedBy, 'workspace_owner');
      assert.deepEqual((await owner('POST', attestPath, scope)).body.task, attestation.body.task);
      const unavailable = await owner('GET', evidencePath());
      assert.equal(unavailable.status, 200);
      assert.deepEqual(unavailable.body.ownerConfirmation, attestation.body.task.ownerAttestation);
      assert.deepEqual(unavailable.body.latestProviderReadback, openingRead.readback);
      assert.deepEqual(unavailable.body.resolution, { status: 'awaiting_verification', unresolved: true, reason: 'sync_before_task' });
      assert.deepEqual(unavailable.body.events.map(({ type }) => type), ['task_opened', 'provider_readback', 'owner_attested']);
      assert.equal(unavailable.body.events[0].correlationId, pending.body.events[0].correlationId);

      let reportStarted;
      let finishRead;
      const started = new Promise((resolve) => { reportStarted = resolve; });
      const release = new Promise((resolve) => { finishRead = resolve; });
      beforeRead = () => { reportStarted(); return release; };
      const syncing = sync();
      try {
        await started;
        await check('unavailable', 'sync_in_progress');
      } finally {
        finishRead();
        beforeRead = undefined;
      }
      assert.equal((await syncing).status, 200);
      const active = await check('still_active');
      assert.equal(active.readback.accountStatus, 'active');
      assert.deepEqual(active.ownerAttestation, attestation.body.task.ownerAttestation);

      accounts = [{ ...deactivated, id: 'U2' }];
      assert.equal((await sync()).status, 200);
      await check('unavailable', 'account_missing');
      accounts = [{ ...deactivated, deactivated: undefined }];
      assert.equal((await sync()).status, 200);
      await check('unavailable', 'account_state_unconfirmed');

      accounts = [deactivated];
      observedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
      assert.equal((await sync()).status, 200);
      await check('unavailable', 'stale_sync');
      observedAt = undefined;
      assert.equal((await sync()).status, 200);
      errorCode = 'SLACK_PAGINATION_LIMIT';
      const incomplete = await sync();
      assert.equal(incomplete.status, 502);
      assert.equal(incomplete.body.snapshot.accounts[0].deactivated, true, 'the failed sync retains its prior baseline');
      await check('unavailable', 'incomplete_sync');
      errorCode = 'SLACK_AUTH_REJECTED';
      assert.equal((await sync()).status, 502);
      await check('unavailable', 'sync_failed');
      errorCode = undefined;

      assert.equal((await owner('POST', `${slackPath}/disconnect`)).status, 200);
      await check('unavailable', 'disconnected');
      workspaceId = 'T2';
      accounts = [{ ...deactivated, connection: 'slack:T2' }];
      assert.equal((await owner('POST', `${slackPath}/reconnect`, { workspaceId })).status, 200);
      await check('unavailable', 'wrong_workspace');
      assert.equal((await owner('POST', `${slackPath}/disconnect`)).status, 200);

      workspaceId = 'T1';
      accounts = [deactivated];
      const restored = await owner('POST', `${slackPath}/reconnect`, { workspaceId });
      assert.equal(restored.status, 200);
      const saveEvent = persistence.saveOffboardingEvent.bind(persistence);
      persistence.saveOffboardingEvent = (task, previous, event, observation) => {
        persistence.saveOffboardingEvent = saveEvent;
        assert.equal(event.status, 'provider_verified');
        assert.ok(persistence.saveSlackObservation({ ...observation, error: 'SLACK_AUTH_REJECTED' }, observation));
        return saveEvent(task, previous, event, observation);
      };
      assert.equal((await owner('POST', readbackPath, scope)).status, 409, 'a changed read cannot be saved as verified');
      const refreshed = await sync();
      savedTask = await check('provider_verified');
      assert.equal(savedTask.status, 'provider_verified');
      assert.equal(savedTask.readback.readRef, refreshed.body.previewRef);
      assert.equal(savedTask.readback.accountStatus, 'deleted');
      assert.equal(savedTask.readback.deactivated, true);
      assert.equal(savedTask.readback.checkedBy, 'workspace_owner');
      assert.ok(Date.parse(savedTask.readback.syncStartedAt) > Date.parse(savedTask.openedAt));
      assert.ok(Date.parse(savedTask.readback.observedAt) >= Date.parse(savedTask.readback.syncStartedAt));
    }, { ...options, persistence });
    await withMaiam(async ({ owner }) => {
      assert.deepEqual((await owner('GET', tasksPath)).body.tasks, [savedTask]);
      const previousReads = reads;
      const exported = await owner('GET', evidencePath());
      assert.equal(exported.status, 200);
      assert.equal(exported.headers.get('content-disposition'), 'attachment; filename="maiam-offboarding-evidence.json"');
      assert.match(exported.headers.get('cache-control'), /no-store/);
      assert.match(exported.headers.get('content-type'), /^application\/json/);
      assert.equal(reads, previousReads, 'exporting recorded evidence never contacts Slack');
      assert.deepEqual((await owner('GET', tasksPath)).body.tasks, [savedTask], 'export leaves the saved task unchanged');
      const { exportedAt, events, ...report } = exported.body;
      assert.ok(Date.parse(exportedAt) >= Date.parse(savedTask.readback.checkedAt));
      assert.deepEqual(report, {
        schemaVersion: 1,
        source: 'slack',
        scope: { provider: 'slack', ...scope, workspaceId: 'T1', outcomeScope: 'account_at_recorded_observation_time' },
        identityDecision: {
          outcome: 'confirmed', linkRef: savedTask.linkRef, matchingEvidence: 'Primary email', mappingVersion: savedLink.mappingVersion,
          reviewerId: savedLink.reviewerId, reviewedAt: savedLink.reviewedAt, observedAt: savedLink.observedAt, readRef: savedLink.readRef
        },
        task: {
          operation: 'manual_account_removal', openedBy: savedTask.openedBy, assigneeId: savedTask.assigneeId, openedAt: savedTask.openedAt,
          departure: { employmentStatus: 'leaver', endDate: '2020-01-01' },
          originalObservation: { status: 'active', observedAt: savedTask.observedAt, readRef: savedTask.readRef },
          board: 'verified',
          steps: savedTask.steps.map(({ id, status, reason, checkedAt, manual }) => ({ id, status, reason, checkedAt, manual }))
        },
        ownerConfirmation: savedTask.ownerAttestation,
        latestProviderReadback: savedTask.readback,
        resolution: { status: 'provider_verified', unresolved: false, reason: null }
      });
      assert.deepEqual(events.at(-1), { type: 'provider_readback', ...savedTask.readback });
      assert.equal(events.filter(({ type }) => type === 'owner_attested').length, 1);
      assert.ok(events.some(({ reason }) => reason === 'wrong_workspace'));
      assert.doesNotMatch(JSON.stringify(exported.body),
        /person@example\.test|Private Slack Name|Private Roster|Test Slack|identityMailRef|rosterFingerprint|syncError|test-owner-token|agentId|budget|billing/);
      accounts = [member];
      assert.equal((await owner('POST', `${slackPath}/sync`)).status, 200);
      assert.equal((await owner('POST', readbackPath, scope)).body.task.status, 'still_active');
      const reopened = await owner('GET', evidencePath());
      assert.equal(reopened.status, 200);
      assert.deepEqual(reopened.body.resolution, { status: 'still_active', unresolved: true, reason: 'still_active' });
      assert.equal(reopened.body.latestProviderReadback.accountStatus, 'active');
      assert.deepEqual(reopened.body.events.slice(-2).map(({ status }) => status), ['provider_verified', 'still_active']);
    }, options);
    const database = new DatabaseSync(databasePath, { readOnly: true });
    try {
      const events = database.prepare(`SELECT event_json FROM workforce_offboarding_events
        WHERE connection = ? AND account_id = ? ORDER BY id`).all(scope.connection, scope.accountId)
        .map(({ event_json }) => JSON.parse(event_json));
      assert.equal(events.filter(({ type }) => type === 'owner_attested').length, 1);
      assert.equal(events.filter(({ type }) => type === 'task_opened').length, 1, 'the retried open added no second event');
      assert.equal(events.filter(({ status }) => status === 'provider_verified').length, 1);
      assert.deepEqual(events.slice(-2).map(({ status }) => status), ['provider_verified', 'still_active']);
    } finally {
      database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a failed observation load does not leave Slack sync locked', async () => {
  const persistence = new SqlitePersistence(':memory:');
  const load = persistence.loadSlackObservation.bind(persistence);
  let failLoad = false;
  persistence.loadSlackObservation = () => {
    if (failLoad) throw new Error('Fixture observation load failed');
    return load();
  };
  const snapshot = {
    workspace: { id: 'T123', name: 'Example workspace' },
    connection: 'slack:T123', accounts: [], emailVisibility: 'unknown',
    observedAt: '2026-11-30T10:00:00.000Z'
  };
  await withMaiam(async ({ owner }) => {
    const path = '/api/workforce/slack/sync';
    failLoad = true;
    assert.equal((await owner('POST', path)).status, 500);
    failLoad = false;
    assert.equal((await owner('GET', '/api/workforce/slack')).body.syncing, false);
    const retry = await owner('POST', path);
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body.snapshot, snapshot);
  }, { persistence, slackReader: async () => snapshot, slackToken: 'fixture' });
});

test('Slack sync preserves the last complete scoped observation on failure and restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-slack-test-'));
  const databasePath = join(directory, 'state.sqlite');
  const token = 'fixture-secret-do-not-store';
  let calls = 0;
  const snapshot = {
    workspace: { id: 'T123', name: 'Example workspace' },
    connection: 'slack:T123',
    emailVisibility: 'available',
    observedAt: '2026-11-30T10:00:00.000Z',
    accounts: [
      { connection: 'slack:T123', id: 'U1', email: 'person@example.test', status: 'active', name: 'Person', accountType: 'multi_channel_guest', workspaceRole: 'member' },
      { connection: 'slack:T123', id: 'U2', email: 'person@example.test', status: 'bot', name: 'Bot' },
      { connection: 'slack:T123', id: 'U3', email: 'person@example.test', status: 'deleted', name: 'Former account', accountType: 'member', workspaceRole: 'owner' },
      { connection: 'slack:T123', id: 'U4', email: 'person@example.test', status: 'invited', name: 'Invitation' },
      { connection: 'slack:T123', id: 'U5', email: 'person@example.test', status: 'external', name: 'External account' }
    ]
  };
  const slackReader = async ({ token: provided, expectedWorkspaceId }) => {
    assert.equal(provided, token);
    calls += 1;
    if (calls === 1) {
      assert.equal(expectedWorkspaceId, undefined);
      return snapshot;
    }
    assert.equal(expectedWorkspaceId, 'T123');
    throw new SlackReadError('SLACK_AUTH_REJECTED');
  };
  try {
    await withMaiam(async ({ agent, call, owner }) => {
      assert.equal((await call('GET', '/api/workforce/slack')).status, 401);
      assert.equal((await agent('POST', '/api/workforce/slack/sync')).status, 401);
      assert.equal(calls, 0);
      const first = await owner('POST', '/api/workforce/slack/sync');
      assert.equal(first.status, 200);
      assert.deepEqual(first.body.snapshot, snapshot);
      const preview = await owner('POST', '/api/workforce/preview', {
        people: [{ id: 'p1', email: 'person@example.test' }], accounts: snapshot.accounts
      });
      assert.equal(preview.body.accounts[0].status, 'suggested');
      assert.equal(preview.body.accounts[1].status, 'needs_review');
      assert.equal(preview.body.accounts[2].status, 'needs_review');
      assert.equal(preview.body.accounts[3].status, 'needs_review');
      assert.equal(preview.body.accounts[4].status, 'needs_review');
      const failed = await owner('POST', '/api/workforce/slack/sync');
      assert.equal(failed.status, 502);
      assert.equal(failed.body.error, 'SLACK_AUTH_REJECTED');
      assert.deepEqual(failed.body.snapshot, snapshot);
      assert.equal(JSON.stringify(failed.body).includes(token), false);
    }, { databasePath, slackReader, slackToken: token });
    await withMaiam(async ({ owner }) => {
      const restored = await owner('GET', '/api/workforce/slack');
      assert.deepEqual(restored.body.snapshot, snapshot);
      assert.equal(restored.body.error, 'SLACK_AUTH_REJECTED');
    }, { databasePath, slackReader, slackToken: token });
    assert.equal((await readFile(databasePath)).includes(Buffer.from(token)), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('concurrent server processes cannot overwrite another completed Slack observation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-slack-concurrent-'));
  const databasePath = join(directory, 'state.sqlite');
  const snapshot = (id) => ({
    workspace: { id, name: id }, connection: `slack:${id}`,
    accounts: [], emailVisibility: 'unknown', observedAt: '2026-11-30T10:00:00.000Z'
  });
  let releaseFirst;
  let signalStarted;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const wait = new Promise((resolve) => { releaseFirst = resolve; });
  const firstReader = async () => { signalStarted(); await wait; return snapshot('T1'); };
  try {
    await withMaiam(async ({ owner: firstOwner }) => {
      await withMaiam(async ({ owner: secondOwner }) => {
        const first = firstOwner('POST', '/api/workforce/slack/sync');
        try {
          await started;
          const second = await secondOwner('POST', '/api/workforce/slack/sync');
          assert.equal(second.status, 200);
        } finally {
          // Release the held read even if an assertion above fails, and let it settle before the servers close.
          releaseFirst();
          await first.catch(() => {});
        }
        assert.equal((await first).status, 409);
        assert.deepEqual((await firstOwner('GET', '/api/workforce/slack')).body.snapshot, snapshot('T2'));
      }, { databasePath, slackReader: async () => snapshot('T2'), slackToken: 'fixture-two' });
    }, { databasePath, slackReader: firstReader, slackToken: 'fixture-one' });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a write blocked by another process answers 503 with a retry hint, changes nothing, and works once the lock clears', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-busy-'));
  const databasePath = join(directory, 'state.sqlite');
  try {
    await withMaiam(async ({ owner, call }) => {
      const other = new DatabaseSync(databasePath);
      other.exec('BEGIN IMMEDIATE'); // a second process holds the write lock
      try {
        const started = Date.now();
        const blocked = await call('PUT', '/api/policy/rules', { body: { rules: refundPolicy }, owner: true });
        assert.equal(blocked.status, 503);
        assert.equal(blocked.headers.get('retry-after'), '1');
        assert.match(blocked.body.error, /busy/);
        assert.ok(Date.now() - started >= 800, 'waited briefly for the lock before giving up');
      } finally {
        other.exec('ROLLBACK');
        other.close();
      }
      const retried = await owner('PUT', '/api/policy/rules', { rules: refundPolicy });
      assert.equal(retried.status, 200);
      assert.equal(retried.body.version, 'policy-2', 'the refused write left no half-applied revision');
    }, { databasePath });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('disconnect archives the workspace and prevents an in-flight sync from restoring it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-slack-retire-'));
  const databasePath = join(directory, 'state.sqlite');
  const slackPath = '/api/workforce/slack';
  const snapshot = (id) => ({
    workspace: { id, name: id }, connection: `slack:${id}`,
    accounts: [{ id: 'U1', connection: `slack:${id}`, status: 'active' }],
    emailVisibility: 'unknown', observedAt: '2026-11-30T10:00:00.000Z'
  });
  let reportStarted;
  let releaseRead;
  const started = new Promise((resolve) => { reportStarted = resolve; });
  const release = new Promise((resolve) => { releaseRead = resolve; });
  try {
    await withMaiam(async ({ owner, call, agent, types }) => {
      assert.equal((await call('POST', `${slackPath}/disconnect`)).status, 401);
      assert.equal((await agent('POST', `${slackPath}/reconnect`, { workspaceId: 'T2' })).status, 401);
      assert.equal((await owner('POST', `${slackPath}/sync`)).status, 200);
      const ledgerBefore = await types();
      await withMaiam(async ({ owner: other }) => {
        const inFlight = other('POST', `${slackPath}/sync`);
        await started;
        try {
          assert.equal((await other('POST', `${slackPath}/disconnect`)).status, 409);
          const retired = await owner('POST', `${slackPath}/disconnect`);
          assert.equal(retired.status, 200);
          assert.equal(retired.body.disconnected, true);
          assert.equal(retired.body.snapshot, null);
          assert.equal(retired.body.retired.workspace.id, 'T1');
        } finally {
          releaseRead();
        }
        assert.equal((await inFlight).status, 409);
        assert.equal((await other('GET', slackPath)).body.snapshot, null);
      }, {
        databasePath, slackToken: 'old-fixture',
        slackReader: async () => { reportStarted(); await release; return snapshot('T1'); }
      });
      assert.equal((await owner('POST', `${slackPath}/sync`)).status, 409);
      assert.deepEqual(await types(), ledgerBefore);
    }, { databasePath, slackToken: 'old-fixture', slackReader: async () => snapshot('T1') });

    await withMaiam(async ({ owner }) => {
      assert.equal((await owner('GET', slackPath)).body.disconnected, true);
      assert.equal((await owner('POST', `${slackPath}/reconnect`, { workspaceId: '' })).status, 400);
      const mismatch = await owner('POST', `${slackPath}/reconnect`, { workspaceId: 'T1' });
      assert.equal(mismatch.status, 502);
      assert.equal(mismatch.body.disconnected, true);
      assert.equal(mismatch.body.snapshot, null);
      const connected = await owner('POST', `${slackPath}/reconnect`, { workspaceId: 'T2' });
      assert.equal(connected.status, 200);
      assert.deepEqual(connected.body.snapshot, snapshot('T2'));
      assert.equal(connected.body.disconnected, false);
    }, {
      databasePath, slackToken: 'new-fixture',
      slackReader: async ({ expectedWorkspaceId }) => {
        if (expectedWorkspaceId !== 'T2') throw new SlackReadError('SLACK_WORKSPACE_MISMATCH');
        return snapshot('T2');
      }
    });
    const database = new DatabaseSync(databasePath);
    try {
      const archive = database.prepare('SELECT snapshot_json FROM slack_retired_observations').all();
      assert.deepEqual(archive.map(({ snapshot_json }) => JSON.parse(snapshot_json)), [snapshot('T1')]);
    } finally {
      database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('identity comes from the key, not the body', async () => {
  await withMaiam(async ({ call, types }) => {
    const res = await call('POST', '/api/v1/actions', { body: { ...email, agentId: 'agent_support' } });
    assert.equal(res.status, 401);
    assert.ok((await types()).includes('auth_failed'));
  });
});

test('high-risk action waits for the owner, runs once, and only with identical args', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const { body } = await agent('POST', '/api/v1/actions', email);
    const id = body.decision.decisionId;
    assert.equal(body.decision.decision, 'approval_required');

    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 403, 'cannot run before approval');
    assert.equal((await agent('POST', `/api/decisions/${id}/approve`)).status, 401, 'agent cannot approve itself');
    assert.equal((await owner('POST', `/api/decisions/${id}/approve`)).status, 200);
    assert.equal((await owner('POST', `/api/decisions/${id}/approve`)).status, 409, 'no double approval');

    const tampered = { ...email, args: { ...email.args, to: 'attacker@evil.test' } };
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, tampered)).status, 403, 'changed args refused');
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 200);
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 403, 'single use');
  });
});

test('agents cannot pick their own risk, and undeclared or critical tools are blocked with evidence', async () => {
  await withMaiam(async ({ agent, types }) => {
    const sneaky = await agent('POST', '/api/v1/actions', { ...email, risk: 'low' });
    assert.equal(sneaky.body.decision.decision, 'approval_required');
    assert.equal((await agent('POST', '/api/v1/actions', { tool: 'payments.refund', args: {} })).body.decision.decision, 'block');
    const undeclared = await agent('POST', '/api/v1/actions', { tool: 'db.drop_table', args: {} });
    assert.match(undeclared.body.decision.reason, /not declared/);
    assert.equal((await types()).filter((t) => t === 'policy_evaluated').length, 3);
  });
});

test('model calls reserve budget first and block before dispatch when over the cap', async () => {
  await withMaiam(async ({ agent, owner, types }) => {
    const ok = { tool: 'llm.generate', args: { prompt: 'Draft a reply', maxOutputTokens: 200 } };
    const { body } = await agent('POST', '/api/v1/actions', ok);
    const run = await agent('POST', `/api/v1/actions/${body.decision.decisionId}/execute`, ok);
    assert.equal(run.status, 200);
    assert.equal(run.body.result.usage.providerUsage.source, 'provider_reported');
    assert.equal(run.body.result.usage.maiamEstimate.label, 'MAIAM estimate');

    const huge = { tool: 'llm.generate', args: { prompt: 'Write a novel', maxOutputTokens: 900000 } };
    const second = await agent('POST', '/api/v1/actions', huge);
    assert.equal((await agent('POST', `/api/v1/actions/${second.body.decision.decisionId}/execute`, huge)).status, 402);
    const log = await types();
    assert.ok(log.includes('usage_reconciled') && log.includes('budget_blocked'));
    assert.equal((await owner('GET', '/api/state')).body.budget.reservedUsd, 0, 'blocked call leaves no reservation');
  });
});

test('sub-agents cannot escalate privileges, and the kill switch cascades', async () => {
  await withMaiam(async ({ agent, call, owner }) => {
    const escalate = await agent('POST', '/api/v1/agents/delegate', { tools: ['db.drop_table'], budgetUsd: 0.01 });
    assert.equal(escalate.status, 403);

    const child = await agent('POST', '/api/v1/agents/delegate', { displayName: 'Lookup helper', tools: ['crm.lookup'], budgetUsd: 0.01 });
    assert.equal(child.status, 201);
    assert.equal(child.body.agent.parentId, 'agent_support');

    await owner('POST', '/api/agents/agent_support/suspend');
    const res = await call('POST', '/api/v1/actions', { body: { tool: 'crm.lookup', args: {} }, key: child.body.apiKey });
    assert.equal(res.body.decision.decision, 'block');
    assert.match(res.body.decision.reason, /suspended/);
  });
});

test('the ledger stays verifiable and the owner console requires a session', async () => {
  await withMaiam(async ({ agent, call, owner }) => {
    await agent('POST', '/api/v1/actions', email);
    assert.equal((await call('GET', '/api/state')).status, 401);
    assert.equal((await owner('GET', '/api/state')).body.ledger.verified, true);
  });
});

test('checkout refuses to run without a Mollie test key', async () => {
  await withMaiam(async ({ owner, base }) => {
    assert.equal((await owner('POST', '/api/billing/checkout')).status, 503);
    const forged = await fetch(`${base}/api/billing/webhook`, { body: 'id=tr_forged', method: 'POST' });
    assert.equal(forged.status, 200);
    assert.equal((await owner('GET', '/api/state')).body.billing.plan, 'free', 'a webhook never grants by itself');
  });
});

test('static assets and request limits', async () => {
  await withMaiam(async ({ agent, base }) => {
    assert.equal((await fetch(`${base}/assets/maiam-sentinel.png`)).status, 200);
    assert.equal((await agent('POST', '/api/v1/actions', { tool: 'x'.repeat(70000) })).status, 413);
  });
});

test('MCP calls pass through the MAIAM action gate', async () => {
  await withMaiam(async ({ agent, call, types }) => {
    const listed = await agent('POST', '/mcp', { id: 1, jsonrpc: '2.0', method: 'tools/list' });
    assert.equal(listed.status, 200);
    assert.ok(listed.body.result.tools.some((tool) => tool.name === 'crm.lookup'));

    const allowed = await agent('POST', '/mcp', { id: 2, jsonrpc: '2.0', method: 'tools/call', params: { arguments: { customer: 'ACME GmbH' }, name: 'crm.lookup' } });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.result.structuredContent.result.simulated, true);

    const waiting = await agent('POST', '/mcp', { id: 3, jsonrpc: '2.0', method: 'tools/call', params: { arguments: { to: 'customer@example.com' }, name: 'email.send' } });
    assert.equal(waiting.body.result.structuredContent.decision.decision, 'approval_required');

    const blocked = await agent('POST', '/mcp', { id: 4, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'db.drop_table' } });
    assert.equal(blocked.body.result.isError, true);
    assert.ok((await types()).includes('execution_succeeded'));
    assert.equal((await call('POST', '/mcp', { body: { id: 5, jsonrpc: '2.0', method: 'tools/list' } })).status, 401);
  });
});

test('framework metadata is owner-set, inherited by sub-agents, and written to the shared ledger', async () => {
  await withMaiam(async ({ call, owner }) => {
    const created = await owner('POST', '/api/agents', {
      agentId: 'agent_openai_demo', budgetUsd: 0.02, displayName: 'OpenAI refund demo', framework: 'openai-agents-sdk', tools: ['payments.refund']
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.agent.framework, 'openai-agents-sdk');

    const action = { tool: 'payments.refund', args: { amountEur: 60 } };
    assert.equal((await call('POST', '/api/v1/actions', { body: action, key: created.body.apiKey })).body.decision.decision, 'allow');
    const child = await call('POST', '/api/v1/agents/delegate', {
      body: { budgetUsd: 0.005, displayName: 'Child', framework: 'plain-python', tools: ['payments.refund'] }, key: created.body.apiKey
    });
    assert.equal(child.status, 201);
    assert.equal(child.body.agent.framework, 'openai-agents-sdk', 'agents cannot self-assign framework metadata when delegating');

    const state = (await owner('GET', '/api/state')).body;
    assert.equal(state.agents.find((agent) => agent.agentId === 'agent_openai_demo').framework, 'openai-agents-sdk');
    const event = state.ledger.events.find((entry) => entry.type === 'policy_evaluated' && entry.agentId === 'agent_openai_demo');
    assert.equal(event.payload.framework, 'openai-agents-sdk');
  });
});

test('owner can revoke tools: it cascades to sub-agents and kills approved-but-unrun decisions', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const child = await agent('POST', '/api/v1/agents/delegate', { displayName: 'Helper', tools: ['crm.lookup'], budgetUsd: 0.01 });
    const { body } = await agent('POST', '/api/v1/actions', email);
    const id = body.decision.decisionId;
    await owner('POST', `/api/decisions/${id}/approve`);

    assert.equal((await agent('POST', '/api/agents/agent_support/tools', { tool: 'email.send', enabled: false })).status, 401, 'agents cannot edit access');
    assert.equal((await owner('POST', '/api/agents/agent_support/tools', { tool: 'email.send', enabled: false })).status, 200);
    assert.equal((await agent('POST', `/api/v1/actions/${id}/execute`, email)).status, 403, 'approval does not outlive revoked access');

    assert.equal((await owner('POST', '/api/agents/agent_support/tools', { tool: 'crm.lookup', enabled: false })).status, 200);
    const state = (await owner('GET', '/api/state')).body;
    assert.deepEqual(state.agents.find((a) => a.parentId).tools, [], 'revocation cascaded to the sub-agent');

    const regrant = await owner('POST', `/api/agents/${child.body.agent.agentId}/tools`, { tool: 'crm.lookup', enabled: true });
    assert.equal(regrant.status, 403, 'a sub-agent cannot be granted what its parent lacks');
  });
});

test('state exposes the server-computed policy outcome for each tool', async () => {
  await withMaiam(async ({ owner }) => {
    const { tools } = (await owner('GET', '/api/state')).body;
    assert.deepEqual(Object.fromEntries(tools.map((t) => [t.tool, t.outcome])), {
      'crm.lookup': 'allow', 'db.drop_table': 'block', 'email.send': 'approval_required', 'llm.generate': 'allow', 'payments.refund': 'block'
    });
  });
});

test('only the owner can version argument-aware policy rules, and every update is audited', async () => {
  await withMaiam(async ({ agent, owner }) => {
    assert.equal((await agent('PUT', '/api/policy/rules', { rules: refundPolicy })).status, 401, 'an agent cannot edit company policy');

    const updated = await owner('PUT', '/api/policy/rules', { rules: refundPolicy });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.version, 'policy-2');

    for (const [amountEur, expected] of [[60, 'allow'], [250, 'approval_required'], [5000, 'block']]) {
      const proposed = await agent('POST', '/api/v1/actions', { tool: 'payments.refund', args: { amountEur } });
      assert.equal(proposed.status, 201);
      assert.equal(proposed.body.decision.decision, expected, `EUR ${amountEur} follows the central policy`);
      assert.equal(proposed.body.decision.policyVersion, 'policy-2');
    }

    const defaultDenied = await agent('POST', '/api/v1/actions', { tool: 'payments.refund', args: { amountEur: -1 } });
    assert.equal(defaultDenied.body.decision.decision, 'block');
    assert.equal(defaultDenied.body.decision.ruleId, null, 'an unmatched action defaults to deny');

    const state = (await owner('GET', '/api/state')).body;
    assert.equal(state.policy.version, 'policy-2');
    const event = state.ledger.events.find((entry) => entry.type === 'policy_rules_updated');
    assert.equal(event.policyVersion, 'policy-2');
    assert.equal(event.payload.version, 'policy-2');
    assert.deepEqual(event.payload.rules, refundPolicy);
  });
});

test('a policy change invalidates a pending approval from the earlier version', async () => {
  await withMaiam(async ({ agent, owner }) => {
    const proposed = await agent('POST', '/api/v1/actions', email);
    assert.equal(proposed.body.decision.policyVersion, 'policy-1');
    await owner('PUT', '/api/policy/rules', { rules: refundPolicy });
    assert.equal((await owner('POST', `/api/decisions/${proposed.body.decision.decisionId}/approve`)).status, 409);
  });
});

test('SQLite keeps agent identity, policy version, decisions, and a verifiable ledger after a restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-persistence-'));
  const databasePath = join(directory, 'maiam.sqlite');
  let server;
  let seeded;
  let seedCallbacks = 0;

  const start = async () => {
    server = createMaiamServer({
      databasePath,
      onSeed: (value) => {
        seedCallbacks += 1;
        assert.ok(value, 'the development bootstrap receives a newly-created identity only');
        seeded ??= value;
      },
      ownerToken: 'restart-owner-token'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => new Promise((resolve) => server.close(resolve));

  try {
    const firstBase = await start();
    const proposed = await fetch(`${firstBase}/api/v1/actions`, {
      body: JSON.stringify(email),
      headers: { authorization: `Bearer ${seeded.apiKey}`, 'content-type': 'application/json' },
      method: 'POST'
    });
    assert.equal(proposed.status, 201);
    const firstDecision = (await proposed.json()).decision;

    const firstOwnerLogin = await fetch(`${firstBase}/login?token=restart-owner-token`, { redirect: 'manual' });
    const firstOwnerCookie = firstOwnerLogin.headers.get('set-cookie').split(';')[0];
    const policyUpdate = await fetch(`${firstBase}/api/policy/rules`, {
      body: JSON.stringify({ rules: refundPolicy }),
      headers: { cookie: firstOwnerCookie, 'content-type': 'application/json' },
      method: 'PUT'
    });
    assert.equal(policyUpdate.status, 200);
    await stop();

    const secondBase = await start();
    assert.equal(seedCallbacks, 1, 'an existing seeded agent does not trigger bootstrap again');
    const lookup = await fetch(`${secondBase}/api/v1/actions/${firstDecision.decisionId}`, {
      headers: { authorization: `Bearer ${seeded.apiKey}` }
    });
    assert.equal(lookup.status, 200, 'the original hashed agent key authenticates after restart');

    const ownerLogin = await fetch(`${secondBase}/login?token=restart-owner-token`, { redirect: 'manual' });
    const ownerCookie = ownerLogin.headers.get('set-cookie').split(';')[0];
    const state = await fetch(`${secondBase}/api/state`, { headers: { cookie: ownerCookie } });
    const persistedState = await state.json();
    assert.equal(persistedState.ledger.verified, true, 'the persisted hash chain still verifies');
    assert.ok(persistedState.decisions.some((decision) => decision.decisionId === firstDecision.decisionId));
    assert.equal(persistedState.policy.version, 'policy-2', 'the policy version survives restart');
    assert.deepEqual(persistedState.policy.rules, refundPolicy, 'the policy rules survive restart');

    const refund = await fetch(`${secondBase}/api/v1/actions`, {
      body: JSON.stringify({ tool: 'payments.refund', args: { amountEur: 60 } }),
      headers: { authorization: `Bearer ${seeded.apiKey}`, 'content-type': 'application/json' },
      method: 'POST'
    });
    assert.equal((await refund.json()).decision.decision, 'allow', 'the restarted server enforces the persisted policy');

    await stop();
    const database = await readFile(databasePath);
    assert.equal(database.includes(Buffer.from(seeded.apiKey)), false, 'SQLite never stores the plaintext agent key');
  } finally {
    if (server?.listening) await stop();
    await rm(directory, { force: true, recursive: true });
  }
});

test('background Slack refresh never makes the first connection, refreshes a connected workspace, and stops on disconnect', async () => {
  let reads = 0;
  const slackReader = async () => {
    reads += 1;
    return {
      connection: 'slack:T1', workspace: { id: 'T1', name: 'Test Slack' }, observedAt: new Date().toISOString(), emailVisibility: 'available',
      accounts: [{ connection: 'slack:T1', id: 'U1', email: 'a@example.test', status: 'active', accountType: 'member', workspaceRole: 'member' }]
    };
  };
  const until = async (check) => {
    for (let i = 0; i < 100 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.ok(check(), 'timed out waiting for the background refresh');
  };
  await withMaiam(async ({ owner }) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(reads, 0, 'the timer must not connect a workspace nobody connected');
    assert.equal((await owner('GET', '/api/workforce/slack')).body.autoSyncMs, 60);

    assert.equal((await owner('POST', '/api/workforce/slack/sync')).status, 200);
    const afterManual = reads;
    await until(() => reads >= afterManual + 2);
    const state = (await owner('GET', '/api/workforce/slack')).body;
    assert.equal(state.error, null);
    assert.equal(typeof state.nextAutoSyncAt, 'string');

    assert.equal((await owner('POST', '/api/workforce/slack/disconnect')).status, 200);
    assert.equal((await owner('GET', '/api/workforce/slack')).body.nextAutoSyncAt, null);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const settled = reads;
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(reads, settled, 'no reads after the workspace is disconnected');
  }, { slackReader, slackToken: 'fixture', slackSyncIntervalMs: 60 });
});

test('P0-A: retrying a failed readback step leaves other steps alone and manual never verifies', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'maiam-offboarding-steps-'));
  const databasePath = join(directory, 'state.sqlite');
  const slackPath = '/api/workforce/slack';
  const tasksPath = '/api/workforce/tasks';
  const stepPath = `${tasksPath}/step`;
  const scope = { connection: 'slack:T1', accountId: 'U1' };
  const member = {
    connection: scope.connection, id: scope.accountId, email: 'person@example.test',
    name: 'Step Person', status: 'active', accountType: 'member', workspaceRole: 'member'
  };
  const deactivated = { ...member, status: 'deleted', deactivated: true };
  let accounts = [member];
  try {
    await withMaiam(async ({ owner }) => {
      const sync = () => owner('POST', `${slackPath}/sync`);
      assert.equal((await sync()).status, 200);
      const preview = await owner('POST', '/api/workforce/preview', {
        slackPreviewRef: (await owner('GET', slackPath)).body.previewRef,
        people: [{ id: member.email, email: member.email, fullName: 'Step Person',
          department: 'Ops', employmentStatus: 'leaver', endDate: '2020-01-01' }]
      });
      const confirmed = await owner('POST', '/api/workforce/links/confirm', { proposal: preview.body.accounts[0].linkProposal });
      const opened = await owner('POST', tasksPath, { proposal: confirmed.body.offboardingProposal });
      assert.equal(opened.status, 200);
      assert.equal(opened.body.task.steps.length, 3);
      assert.equal((await owner('GET', tasksPath)).body.board.upcoming, 1);

      assert.equal((await sync()).status, 200);
      const failed = await owner('POST', `${tasksPath}/readback`, scope);
      assert.equal(failed.body.task.status, 'still_active');
      assert.equal(failed.body.task.steps.find((step) => step.id === 'readback').status, 'failed');
      assert.equal((await owner('GET', tasksPath)).body.board.needs_attention, 1);

      const retried = await owner('POST', stepPath, { ...scope, stepId: 'readback', action: 'retry' });
      assert.equal(retried.status, 200);
      assert.equal(retried.body.task.steps.find((step) => step.id === 'remove').status, 'pending');
      assert.equal(retried.body.task.status, 'still_active');

      const manual = await owner('POST', stepPath, { ...scope, stepId: 'readback', action: 'manual' });
      assert.equal(manual.status, 200);
      assert.equal(manual.body.task.steps.find((step) => step.id === 'readback').status, 'done');
      assert.equal(manual.body.task.steps.find((step) => step.id === 'readback').manual, true);
      assert.equal(manual.body.task.status, 'still_active', 'manual completion must not claim Verified');
      assert.equal((await owner('GET', tasksPath)).body.board.verified, 0);

      accounts = [deactivated];
      assert.equal((await sync()).status, 200);
      const verified = await owner('POST', stepPath, { ...scope, stepId: 'readback', action: 'retry' });
      assert.equal(verified.status, 400, 'a manually completed readback is not retryable until failed again');
      const check = await owner('POST', `${tasksPath}/readback`, scope);
      assert.equal(check.body.task.status, 'provider_verified');
      assert.equal(check.body.task.steps.find((step) => step.id === 'readback').status, 'verified');
      assert.equal((await owner('GET', tasksPath)).body.board.verified, 1);
      const evidence = await owner('GET', `${tasksPath}/evidence?${new URLSearchParams(scope)}`);
      assert.equal(evidence.body.task.board, 'verified');
      assert.ok(evidence.body.task.steps.some((step) => step.status === 'verified'));
      assert.ok(evidence.body.events.some((event) => event.type === 'step_retried'));
      assert.ok(evidence.body.events.some((event) => event.type === 'step_manual'));
    }, {
      databasePath, slackToken: 'fixture',
      slackReader: async () => ({
        connection: 'slack:T1', workspace: { id: 'T1', name: 'Step Slack' },
        observedAt: new Date().toISOString(), accounts, emailVisibility: 'available'
      })
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('A1: state-changing requests from another page or with a form body are refused before anything changes', async () => {
  const slackReader = async () => ({
    connection: 'slack:T1', workspace: { id: 'T1', name: 'Test Slack' }, observedAt: new Date().toISOString(), emailVisibility: 'available',
    accounts: [{ connection: 'slack:T1', id: 'U1', email: 'a@example.test', status: 'active', accountType: 'member', workspaceRole: 'member' }]
  });
  await withMaiam(async ({ owner, call, base }) => {
    assert.equal((await owner('POST', '/api/workforce/slack/sync')).status, 200);
    const sameOrigin = { origin: base };
    const foreign = [
      { origin: 'http://127.0.0.1:1' },                 // another local port is a different origin
      { origin: 'http://localhost:1' },
      { origin: 'https://example.test' },
      { origin: 'null' },                               // sandboxed or redirected pages
      { 'sec-fetch-site': 'same-site' },                // browser says it came from a sibling origin
      { 'sec-fetch-site': 'cross-site' },
      { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:1' }
    ];
    const writes = [
      ['POST', '/api/workforce/slack/disconnect'],
      ['POST', '/api/workforce/slack/sync'],
      ['POST', '/api/workforce/slack/reconnect'],
      ['POST', '/api/workforce/slack/demo-removal'],
      ['POST', '/api/workforce/preview'],
      ['POST', '/api/workforce/tasks'],
      ['POST', '/api/workforce/tasks/step'],
      ['POST', '/api/billing/sync'],
      ['PUT', '/api/policy/rules']
    ];
    for (const headers of foreign) {
      for (const [method, path] of writes) {
        const response = await call(method, path, { owner: true, headers });
        assert.equal(response.status, 403, `${method} ${path} with ${JSON.stringify(headers)} must be refused`);
      }
    }
    assert.equal((await owner('GET', '/api/workforce/slack')).body.disconnected, false, 'a refused request changes nothing');

    // Reads are not blocked, and the page's own requests (matching origin, same-origin fetch) still work.
    assert.equal((await call('GET', '/api/workforce/slack', { owner: true, headers: { origin: 'https://example.test' } })).status, 200);
    assert.equal((await call('POST', '/api/workforce/slack/sync', { owner: true, headers: { ...sameOrigin, 'sec-fetch-site': 'same-origin' } })).status, 200);
    // Scripts and tools that send no Origin keep working (the agent API, curl, the demo agent).
    assert.equal((await owner('POST', '/api/workforce/slack/sync')).status, 200);
    assert.equal((await call('POST', '/api/workforce/slack/disconnect', { owner: true, headers: sameOrigin })).status, 200);
  }, { slackReader, slackToken: 'fixture' });
});
