// Real-click UI checks. Run with `npm run test:ui` (needs Playwright and Edge or Chromium; not part of `npm test`).
// Each test starts its own sample workspace (scripts/workforce-demo.js) so state never leaks between tests.
// A test fails on any page error, console error, failed request or HTTP error it did not expect.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

let browser;
let nextPort = 4391;
const TIMEOUT = 10_000;

before(async () => {
  browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch());
});
after(async () => { await browser?.close(); });

function startServer(port, extraEnv) {
  const child = spawn(process.execPath, ['scripts/workforce-demo.js'], {
    env: { ...process.env, MAIAM_DEMO_PORT: String(port), ...extraEnv }, stdio: ['ignore', 'pipe', 'inherit']
  });
  // A server that is slow to start must be killed when we give up, or it comes up late, holds its port and breaks the next run.
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (finish, value) => { if (!settled) { settled = true; clearTimeout(timer); finish(value); } };
    const fail = (error) => { child.kill(); settle(reject, error); };
    const timer = setTimeout(() => fail(new Error('Sample workspace did not start')), 10_000);
    child.once('error', fail);
    child.once('exit', () => fail(new Error('Sample workspace exited before it started')));
    child.stdout.on('data', (chunk) => { if (String(chunk).includes('sample workspace')) settle(resolve, child); });
  });
}

// Runs one test against a fresh sample workspace. `allow` lists HTTP statuses the test expects to see.
async function withApp(run, { allow = [], env = {} } = {}) {
  const port = nextPort++;
  const server = await startServer(port, env);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  const problems = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`);
  });
  page.on('requestfailed', (request) => problems.push(`request failed: ${request.url()}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !allow.includes(response.status())) problems.push(`HTTP ${response.status()} ${response.url()}`);
  });
  try {
    await page.goto(`http://127.0.0.1:${port}/#overview`);
    await page.getByRole('button', { name: 'Enter MAIAM' }).click();
    await run(page);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
    server.kill();
  }
}

const visiblePage = (page) => page.locator('[data-page]:not([hidden])');
// Waits for the named page to be the one showing. Reading the heading straight after a click races the page switch.
const onPage = (page, name) => visiblePage(page).locator('h1').filter({ hasText: new RegExp(`^${name}$`) }).waitFor();
const roster = {
  dateFormat: 'dmy', hrFields: { department: 'dept' }, departmentAliases: { 'Sales - EMEA': 'Sales EMEA' },
  people: [
    { id: 'hr-01', fullName: 'Morgan Lee', email: 'morgan@example.test', dept: 'Sales - EMEA', employmentStatus: 'leaver', endDate: '20/11/2026' },
    { id: 'hr-08', fullName: 'Mojn', email: 'mojn@example.test', dept: 'Sl-EMEA', employmentStatus: 'leaver', endDate: '29/11/2026' }
  ],
  accounts: []
};

test('opens on the Overview and every sidebar link opens its own page', () => withApp(async (page) => {
  await onPage(page, 'Overview');
  // count() does not wait, so wait for the four cards instead of reading the count right after the first one appears.
  await page.waitForFunction(() => document.querySelectorAll('#ov-metrics .metric').length === 4);
  for (const name of ['Connections', 'Identity preview', 'Agent overview', 'Access map', 'Approvals', 'Spend', 'Audit log', 'Plans', 'Overview']) {
    await page.locator('nav').getByRole('link', { name, exact: true }).click();
    await onPage(page, name);
  }
  assert.equal(await page.locator('nav').getByRole('link', { name: /Provisioning|Applications|Reviews/ }).count(), 0, 'unbuilt pages must not be links');
}));

test('Overview links go where they say', () => withApp(async (page) => {
  await page.getByRole('link', { name: /Privileged accounts/ }).click();
  await onPage(page, 'Connections');
  await page.locator('nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await page.getByRole('link', { name: /Upcoming/ }).click();
  await onPage(page, 'Identity preview');
  await page.getByRole('group', { name: 'Offboarding board filters' }).getByRole('button', { name: /Verified/ }).waitFor();
}));

test('Slack sync and a simulated removal show Deactivated and update the Overview', () => withApp(async (page) => {
  await page.locator('nav').getByRole('link', { name: 'Connections', exact: true }).click();
  const morgan = page.locator('#slack-accounts tbody tr', { hasText: 'Morgan Lee' });
  await morgan.waitFor();
  assert.match(await morgan.textContent(), /Active/);
  await page.getByRole('button', { name: 'Sync members' }).click();
  await page.locator('.connection-facts', { hasText: 'Just now' }).waitFor();
  await page.getByRole('button', { name: 'Simulate Morgan removal' }).click();
  await page.getByRole('button', { name: 'Sync members' }).click();
  await page.locator('#slack-accounts tbody tr', { hasText: /Morgan Lee.*Deactivated/ }).waitFor();
  await page.locator('nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await page.locator('#ov-metrics .metric', { hasText: 'Deactivated' }).filter({ hasText: '2' }).waitFor();
}));

test('a Slack read that changes behind the page is recovered, then the preview runs', () => withApp(async (page) => {
  await page.locator('nav').getByRole('link', { name: 'Connections', exact: true }).click();
  await page.getByRole('button', { name: 'Sync members' }).click();
  await page.locator('.connection-facts', { hasText: 'Just now' }).waitFor();
  await page.getByRole('button', { name: 'Use accounts in identity preview' }).click();
  await onPage(page, 'Identity preview');
  await page.locator('#workforce-input').fill(JSON.stringify(roster));
  await page.evaluate(() => fetch('/api/workforce/slack/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
  await page.getByRole('button', { name: 'Preview mapping' }).click();
  await page.locator('#workforce-status', { hasText: 'newest read is now selected' }).waitFor();
  await page.getByRole('button', { name: 'Preview mapping' }).click();
  await page.locator('#workforce-status', { hasText: '2 people' }).waitFor();
  await page.locator('#workforce-results tbody tr', { hasText: 'Morgan Lee' }).first().waitFor();
}, { allow: [409] }));

test('bad roster input gets a plain message, never a crash', () => withApp(async (page) => {
  await page.locator('nav').getByRole('link', { name: 'Identity preview', exact: true }).click();
  await page.locator('#workforce-input').fill('not json');
  await page.getByRole('button', { name: 'Preview mapping' }).click();
  await page.locator('#workforce-status', { hasText: 'Enter valid JSON' }).waitFor();
  await page.locator('#workforce-input').fill('{"people":[{"id":"x"}]}');
  await page.getByRole('button', { name: 'Preview mapping' }).click();
  await page.waitForFunction(() => document.getElementById('workforce-status').textContent.length > 0);
  const message = await page.locator('#workforce-status').textContent();
  assert.doesNotMatch(message, /undefined|\[object|TypeError|at .*\.js/);
  await page.getByRole('button', { name: 'Load example' }).click();
  await page.getByRole('button', { name: 'Preview mapping' }).click();
  await page.locator('#workforce-status', { hasText: /people/ }).waitFor();
}, { allow: [400] }));

test('with background refresh on, a removal shows up without clicking Sync', () => withApp(async (page) => {
  await page.locator('nav').getByRole('link', { name: 'Connections', exact: true }).click();
  await page.locator('#slack-auto', { hasText: 'Refreshes automatically' }).waitFor();
  const morgan = page.locator('#slack-accounts tbody tr', { hasText: 'Morgan Lee' });
  assert.match(await morgan.textContent(), /Active/);
  await page.getByRole('button', { name: 'Simulate Morgan removal' }).click();
  // No click on Sync members. The server re-reads Slack on its own and the page follows.
  await page.locator('#slack-accounts tbody tr', { hasText: /Morgan Lee.*Deactivated/ }).waitFor({ timeout: 15000 });
  await page.locator('nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await page.locator('#ov-metrics .metric', { hasText: 'Deactivated' }).filter({ hasText: '2' }).waitFor();
  await page.locator('#ov-sources', { hasText: 'refreshes every' }).waitFor();
}, { env: { MAIAM_DEMO_SYNC_MS: '1500' } }));

test('the layout stays usable at phone and tablet widths', () => withApp(async (page) => {
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [hash, name, probe] of [['overview', 'Overview', '#ov-metrics'], ['connections', 'Connections', '.connection-facts'], ['connections', 'Connections', '.connector-card'], ['connections', 'Connections', '.check'], ['workforce', 'Identity preview', '#workforce-input']]) {
      await page.evaluate((target) => { location.hash = target; }, hash);
      await onPage(page, name);
      const layout = await page.evaluate((selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return {
          columns: getComputedStyle(document.querySelector('.shell')).gridTemplateColumns.trim().split(/\s+/).length,
          sidebar: document.querySelector('.sidebar').getBoundingClientRect().width,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          right: box.right, width: box.width
        };
      }, probe);
      const where = `${name} at ${width}px`;
      assert.equal(layout.columns, 1, `${where}: the sidebar must not keep its own column`);
      assert.ok(layout.sidebar >= width - 1 && layout.sidebar <= width, `${where}: sidebar is ${layout.sidebar}px wide`);
      assert.ok(layout.overflow <= 0, `${where}: the page scrolls sideways by ${layout.overflow}px`);
      assert.ok(layout.width > 0 && layout.right <= width, `${where}: ${probe} sticks out to ${layout.right}px`);
    }
  }
}));

test('with no Slack read the Overview shows a dash, never a zero', () => withApp(async (page) => {
  const rows = ['Privileged accounts', 'Guests and external'];
  const countOf = (title) => page.locator('.work-row', { hasText: title }).locator('.count');
  for (const title of rows) assert.match(await countOf(title).textContent(), /^\d+$/, `${title} shows a real number while a read exists`);
  await page.evaluate(() => fetch('/api/workforce/slack/disconnect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
  await page.locator('nav').getByRole('link', { name: 'Connections', exact: true }).click();
  await onPage(page, 'Connections');
  await page.locator('nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await onPage(page, 'Overview');
  for (const title of rows) await countOf(title).filter({ hasText: '—' }).waitFor();
  await page.locator('#ov-metrics .metric', { hasText: 'Slack accounts' }).locator('strong', { hasText: '—' }).waitFor();
}));

const connectionsPage = async (page) => {
  // The link's name gains "A connection needs attention" while the warning dot shows, so match the start.
  await page.locator('nav').getByRole('link', { name: /^Connections/ }).click();
  await onPage(page, 'Connections');
  await page.waitForFunction(() => document.querySelectorAll('.connector-card').length === 5);
};
const card = (page, id) => page.locator(`[data-connector="${id}"]`);
const check = (page, id) => page.locator(`#slack-checks li[data-check="${id}"]`);

test('Connections shows every tool with Corma states, and the Slack checks follow the real read', () => withApp(async (page) => {
  await connectionsPage(page);
  await card(page, 'slack').locator('.badge', { hasText: /^Connected$/ }).waitFor();
  for (const id of ['google', 'entra', 'okta', 'github']) {
    await card(page, id).locator('.badge', { hasText: /^Unavailable$/ }).waitFor();
    assert.equal(await card(page, id).getByRole('button').count(), 0, `${id} has nothing to click yet`);
    await card(page, id).locator('dd', { hasText: 'Not collected yet' }).waitFor();
  }
  // The sample read is three days old, so the card says so before any sync.
  await card(page, 'slack').locator('.connector-reason', { hasText: '24 hours old' }).waitFor();
  await check(page, 'workspace').filter({ hasText: 'TDEMO' }).waitFor();
  await page.locator('#connect-slack-summary', { hasText: '7 of 7 checks passed' }).waitFor();
  await check(page, 'preview-limit').locator('.badge', { hasText: 'Passed' }).waitFor();
  await page.locator('#consent-scopes [data-scope="scope-email"] .badge', { hasText: 'Granted' }).waitFor();
  assert.equal(await card(page, 'slack').getAttribute('class').then((c) => c.includes('failing')), false, 'a healthy card has no failure border');
  assert.equal(await page.locator('#nav-connections-warn').isVisible(), false, 'no warning dot while nothing needs attention');
  await page.getByRole('button', { name: 'Sync members' }).click();
  await card(page, 'slack').locator('time', { hasText: 'Just now' }).waitFor();
  assert.equal(await card(page, 'slack').locator('.connector-reason').count(), 0, 'a fresh healthy read has no warning');
  await card(page, 'slack').getByRole('button', { name: 'Review Slack checks' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'connect-slack-title');
  await page.getByRole('button', { name: 'Disconnect workspace' }).click();
  await card(page, 'slack').locator('.badge', { hasText: /^Available$/ }).waitFor();
  await check(page, 'workspace').locator('.badge', { hasText: 'Not checked yet' }).waitFor();
  await page.locator('#connect-slack-summary', { hasText: '1 of 7 checks passed' }).waitFor();
}));

test('a Slack app without users:read.email is told exactly what to fix', () => withApp(async (page) => {
  await connectionsPage(page);
  await check(page, 'scope-email').locator('.badge', { hasText: 'Fix needed' }).waitFor();
  await check(page, 'scope-email').locator('.check-fix', { hasText: 'Add users:read.email' }).waitFor();
  await check(page, 'email-visible').locator('.badge', { hasText: 'Fix needed' }).waitFor();
  await check(page, 'scope-members').locator('.badge', { hasText: 'Passed' }).waitFor();
  await page.locator('#consent-scopes [data-scope="scope-email"] .badge', { hasText: 'Missing' }).waitFor();
  await page.locator('#consent-scopes [data-scope="scope-members"] .badge', { hasText: 'Granted' }).waitFor();
  await page.getByRole('button', { name: 'Sync members' }).click();
  await card(page, 'slack').locator('.connector-reason', { hasText: 'cannot read email addresses' }).waitFor();
  await card(page, 'slack').locator('dd', { hasText: 'not permitted' }).waitFor();
  await page.locator('#connect-slack-summary', { hasText: 'to fix' }).waitFor();
}, { env: { MAIAM_DEMO_SLACK_SCOPES: 'users:read' } }));

test('with no Slack token on the server the card says Available and never asks for a token on the page', () => withApp(async (page) => {
  await connectionsPage(page);
  await card(page, 'slack').locator('.badge', { hasText: /^Available$/ }).waitFor();
  await card(page, 'slack').locator('.connector-reason', { hasText: 'No token on the server' }).waitFor();
  assert.equal(await page.locator('#nav-connections-warn').isVisible(), false, 'Available is not a warning');
  await check(page, 'token').locator('.badge', { hasText: 'Fix needed' }).waitFor();
  await check(page, 'token').locator('.check-fix', { hasText: 'Do not paste the token' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sync members' }).isDisabled(), true);
  assert.equal(await page.locator('main input[type="password"], main input[name*="token" i]').count(), 0, 'no token field on the page');
  await card(page, 'slack').getByRole('button', { name: 'Connect Slack' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'connect-slack-title');
}, { env: { MAIAM_DEMO_NO_TOKEN: '1' } }));

test('a rejected Slack token shows Invalid credentials and keeps the last good read', () => withApp(async (page) => {
  await connectionsPage(page);
  await card(page, 'slack').locator('.badge', { hasText: /^Connected$/ }).waitFor();
  await page.getByRole('button', { name: 'Sync members' }).click();
  await card(page, 'slack').locator('.badge', { hasText: /^Invalid credentials$/ }).waitFor();
  await card(page, 'slack').locator('.connector-reason', { hasText: 'rejected' }).waitFor();
  await check(page, 'accepted').locator('.check-fix', { hasText: 'Bot User OAuth Token' }).waitFor();
  await check(page, 'accepted').locator('.badge', { hasText: 'Fix needed' }).waitFor();
  await check(page, 'accepted').locator('.check-fix', { hasText: 'Sync members' }).waitFor();
  await page.locator('#slack-accounts tbody tr', { hasText: 'Morgan Lee' }).waitFor();

  // Failure anatomy: red border, a read chip that says it failed, workspace subtitle, Reason and a Retest button.
  assert.match(await card(page, 'slack').getAttribute('class'), /failing/);
  await card(page, 'slack').locator('.chip.critical', { hasText: 'reads' }).waitFor();
  await card(page, 'slack').locator('.connector-sub', { hasText: 'Slack demo workspace' }).waitFor();
  await card(page, 'slack').locator('.connector-reason b', { hasText: /^Reason$/ }).waitFor();
  await card(page, 'slack').getByRole('button', { name: 'Review Slack checks' }).waitFor();

  // The Connectors nav item warns on every page, not just this one.
  await page.locator('#nav-connections-warn').waitFor({ state: 'visible' });
  await page.locator('nav').getByRole('link', { name: 'Overview', exact: true }).click();
  await onPage(page, 'Overview');
  await page.locator('#nav-connections-warn').waitFor({ state: 'visible' });
  await connectionsPage(page);

  // Retest with the keyboard only: it runs the same read again, and focus stays on the redrawn card.
  await card(page, 'slack').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Retest');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.dataset?.connector === 'slack');
  await card(page, 'slack').locator('.badge', { hasText: /^Invalid credentials$/ }).waitFor();
}, { env: { MAIAM_DEMO_AUTH_REJECTED: '1' }, allow: [502] }));

test('the card button works from the keyboard alone and moves focus to the setup panel', () => withApp(async (page) => {
  await connectionsPage(page);
  await card(page, 'slack').locator('.badge', { hasText: /^Connected$/ }).waitFor();
  await card(page, 'slack').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Review Slack checks');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.id === 'connect-slack-title');
}));