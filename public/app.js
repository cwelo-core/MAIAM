// Presentation only. Every decision shown here was made and enforced by the server.
const $ = (id) => document.getElementById(id);
const usd = (value) => `$${value.toFixed(value < 1 ? 4 : 2)}`;
const time = (iso) => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
const decisionLabel = { allow: 'Allowed', approval_required: 'Needs approval', block: 'Blocked' };
const eventTone = {
  approval_granted: 'good', execution_succeeded: 'good', entitlement_granted: 'good',
  auth_failed: 'bad', budget_blocked: 'bad', delegation_refused: 'bad', execution_refused: 'bad', agent_suspended: 'bad', approval_rejected: 'bad'
};

// Tiny element helper: text is always set via textContent, never parsed as HTML.
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') element.className = value;
    else if (key === 'style') element.style.cssText = value ?? ''; // CSSOM, allowed by the strict CSP
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== false) element.setAttribute(key, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3200);
}

async function api(method, path) {
  const response = await fetch(path, { headers: { 'content-type': 'application/json' }, method });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

const act = (method, path, message) => async (event) => {
  event.currentTarget.disabled = true;
  try {
    const body = await api(method, path);
    if (message) toast(message);
    await refresh();
    return body;
  } catch (error) {
    toast(error.message);
    await refresh();
  }
};

function renderPills(state) {
  $('pills').replaceChildren(
    h('span', { class: 'pill' }, 'Policy ', h('b', {}, state.policyVersion)),
    h('span', { class: 'pill' }, h('span', { class: `dot ${state.llmMode === 'openai' ? 'ok' : 'warn'}` }), 'OpenAI ', h('b', {}, state.llmMode === 'openai' ? 'connected' : 'simulated')),
    h('span', { class: 'pill' }, h('span', { class: `dot ${state.billing.mollie === 'test' ? 'ok' : 'warn'}` }), 'Mollie ', h('b', {}, state.billing.mollie === 'test' ? 'test mode' : 'not connected')),
    h('span', { class: 'pill' }, h('span', { class: `dot ${state.ledger.verified ? 'ok' : 'bad'}` }), 'Ledger ', h('b', {}, state.ledger.verified ? `verified · ${state.ledger.length}` : 'BROKEN'))
  );
}

// Demo checklist: each item is proven by real ledger events or decisions, never by the UI.
const journey = [
  ['Agent registered with an accountable owner', (types) => types.has('agent_registered')],
  ['Low-risk read allowed and run', (types, ds) => ds.some((d) => d.tool === 'crm.lookup' && d.executed)],
  ['Model cost held first, then settled', (types) => types.has('usage_reconciled')],
  ['Risky email waited for the owner', (types) => types.has('approval_granted') || types.has('approval_rejected')],
  ['Swapped recipient refused', (types, ds, all) => all.some((e) => e.type === 'execution_refused' && /differs/.test(e.payload.reason))],
  ['Replayed approval refused', (types, ds, all) => all.some((e) => e.type === 'execution_refused' && /already used/.test(e.payload.reason))],
  ['Critical refund blocked', (types, ds) => ds.some((d) => d.tool === 'payments.refund' && d.decision === 'block')],
  ['Undeclared tool blocked', (types, ds) => ds.some((d) => /not declared/.test(d.reason))],
  ['Runaway model cost stopped', (types) => types.has('budget_blocked')],
  ['Sub-agent privilege grab refused', (types) => types.has('delegation_refused')],
  ['Kill switch cut off the family', (types, ds, all) => all.some((e) => e.type === 'agent_suspended' && e.payload.cascade?.length)],
  ['Ledger verified end to end', (types, ds, all, state) => state.ledger.verified && all.length > 1]
];

function renderJourney(state) {
  const all = state.ledger.events;
  const types = new Set(all.map((e) => e.type));
  $('journey').replaceChildren(...journey.map(([label, proven], index) => {
    const done = proven(types, state.decisions, all, state);
    return h('li', { class: done ? 'done' : '' }, h('i', {}, done ? '✓' : String(index + 1)), label);
  }));
}

let lastPending = 0;
function renderNav(state) {
  const pending = state.decisions.filter((d) => d.status === 'pending_approval' && !d.expired).length;
  $('nav-pending').hidden = pending === 0;
  $('nav-pending').textContent = String(pending);
  if (pending > lastPending && currentPage() !== 'approvals') toast('A high-risk action is waiting for you in Approvals.');
  lastPending = pending;
}

function renderStats(state) {
  const pending = state.decisions.filter((d) => d.status === 'pending_approval' && !d.expired).length;
  const blocked = state.decisions.filter((d) => d.decision === 'block').length;
  const active = state.agents.filter((a) => a.status === 'active').length;
  const stat = (label, value, attention) => h('div', { class: `stat${attention ? ' attention' : ''}` }, h('span', {}, label), h('strong', {}, String(value)));
  $('stats').replaceChildren(
    stat('Active agents', `${active}/${state.agents.length}`),
    stat('Waiting for you', pending, pending > 0),
    stat('Blocked actions', blocked),
    stat('Spend (MAIAM est.)', usd(state.budget.committedUsd))
  );
}

function countdown(expiresAt) {
  const seconds = Math.max(0, Math.round((Date.parse(expiresAt) - Date.now()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

let gateKey = null;
function renderGate(state) {
  const pending = state.decisions.filter((d) => d.status === 'pending_approval' && !d.expired);
  const key = pending.map((d) => d.decisionId).join();
  if (key === gateKey) {
    // Same requests as last tick: only tick the countdowns, so buttons and animations stay put.
    document.querySelectorAll('[data-expires]').forEach((node) => { node.textContent = countdown(node.dataset.expires); });
    return;
  }
  gateKey = key;
  if (!pending.length) {
    $('gate').replaceChildren(h('div', { class: 'empty' },
      h('img', { alt: '', src: '/assets/maiam-sentinel.png' }),
      h('div', {}, h('strong', {}, 'Nothing at the gate.'), 'High-risk actions from your agents will wait here for you.')));
    return;
  }
  const agentName = (id) => state.agents.find((a) => a.agentId === id)?.displayName ?? id;
  $('gate').replaceChildren(...pending.map((d) => {
    return h('article', { class: 'request' },
      h('div', { class: 'request-top' },
        h('strong', {}, `${agentName(d.agentId)} wants to run `, h('code', {}, d.tool)),
        h('span', { class: `chip ${d.risk}` }, `${d.risk} risk`)),
      h('dl', { class: 'args' }, ...Object.entries(d.args).map(([key, value]) =>
        h('div', {}, h('dt', {}, key), h('dd', {}, typeof value === 'string' ? value : JSON.stringify(value))))),
      h('p', { class: 'reason-line' }, d.reason),
      h('div', { class: 'request-foot' },
        h('span', { class: 'meta mono' }, `digest ${d.actionDigest.slice(0, 12)}… · expires in `, h('span', { 'data-expires': d.expiresAt }, countdown(d.expiresAt))),
        h('div', { class: 'actions' },
          h('button', { class: 'button ghost', onclick: act('POST', `/api/decisions/${d.decisionId}/reject`, 'Rejected. The agent cannot run it.') }, 'Reject'),
          h('button', { class: 'button approve', onclick: act('POST', `/api/decisions/${d.decisionId}/approve`, 'Approved for this exact request, one run.') }, 'Approve exact request'))));
  }));
}

function outcome(d) {
  if (d.executed) return 'Executed';
  if (d.status === 'consumed') return 'Run started';
  if (d.status === 'rejected') return 'Rejected';
  if (d.expired) return 'Expired';
  if (d.status === 'approved') return 'Approved, not run';
  if (d.status === 'pending_approval') return 'Waiting';
  return d.decision === 'block' ? 'Stopped' : 'Ready';
}

function renderFeed(state) {
  const agentName = (id) => state.agents.find((a) => a.agentId === id)?.displayName ?? id;
  if (!state.decisions.length) {
    $('feed').replaceChildren(h('tr', {}, h('td', { colspan: 6, class: 'reason' }, 'No agent has asked for anything yet.')));
    return;
  }
  $('feed').replaceChildren(...state.decisions.map((d) => h('tr', { title: d.reason },
    h('td', { class: 'mono' }, time(d.createdAt)),
    h('td', {}, agentName(d.agentId)),
    h('td', {}, h('code', {}, d.tool)),
    h('td', {}, h('span', { class: `chip ${d.risk}` }, d.risk)),
    h('td', {}, h('span', { class: `badge ${d.decision}` }, decisionLabel[d.decision])),
    h('td', { class: 'reason' }, outcome(d)))));
}

function renderAgents(state) {
  const ordered = [];
  const visit = (parentId, depth) => state.agents.filter((a) => a.parentId === parentId)
    .forEach((a) => { ordered.push({ ...a, depth }); visit(a.agentId, depth + 1); });
  visit(null, 0);

  $('agents').replaceChildren(...ordered.map((a) => {
    const spent = a.budget.committedUsd + a.budget.reservedUsd;
    const pct = Math.min(100, (spent / a.budget.limitUsd) * 100);
    const suspended = a.status !== 'active';
    return h('li', { class: `agent${a.depth ? ' child' : ''}${suspended ? ' suspended' : ''}`, style: a.depth > 1 ? `margin-left:${22 * a.depth}px` : undefined },
      h('div', { class: 'agent-top' },
        h('div', {},
          h('strong', {}, a.displayName, suspended ? ' · suspended' : ''),
          h('small', { class: 'mono' }, a.parentId ? `${a.agentId} ← spawned by ${a.parentId}` : `${a.agentId} · owner ${a.ownerId}`)),
        suspended
          ? h('button', { class: 'button small ghost', onclick: act('POST', `/api/agents/${a.agentId}/resume`, `${a.displayName} resumed.`) }, 'Resume')
          : h('button', { class: 'button small danger', onclick: act('POST', `/api/agents/${a.agentId}/suspend`, `${a.displayName} and its sub-agents are cut off.`) }, 'Kill switch')),
      h('div', { class: 'chips' }, ...a.tools.map((t) => h('span', { class: `chip ${t.risk}`, title: `${t.risk} risk` }, t.tool))),
      h('div', {},
        h('div', { class: 'bar' }, h('span', { style: `width:${pct}%` })),
        h('div', { class: 'bar-label' }, h('span', {}, `${usd(spent)} used`), h('span', {}, `cap ${usd(a.budget.limitUsd)}`))));
  }));
}

function renderSpend(state) {
  const { budget, billing } = state;
  const plan = billing.plans[billing.plan];
  $('plan-tag').textContent = `${plan.label} plan`;
  const pct = Math.min(100, ((budget.committedUsd + budget.reservedUsd) / budget.limitUsd) * 100);
  const canUpgrade = billing.plan === 'free';

  $('spend').replaceChildren(
    h('div', { class: 'big' }, usd(budget.committedUsd), h('small', {}, ` of ${usd(budget.limitUsd)} workspace cap`)),
    h('div', { class: 'bar', style: 'margin-top:10px' }, h('span', { style: `width:${pct}%` })),
    h('div', { class: 'sources' },
      h('div', {}, h('span', {}, 'Provider-reported tokens (OpenAI)'), h('strong', { class: 'mono' }, `${budget.providerReported.inputTokens} in · ${budget.providerReported.outputTokens} out`)),
      h('div', {}, h('span', {}, 'MAIAM estimate'), h('strong', { class: 'mono' }, usd(budget.committedUsd))),
      h('div', {}, h('span', {}, 'Held for in-flight calls'), h('strong', { class: 'mono' }, usd(budget.reservedUsd))),
      h('div', {}, h('span', {}, 'Rate card'), h('span', { class: 'mono' }, budget.rateCardVersion))),
    canUpgrade
      ? h('div', { class: 'upgrade' },
        h('p', {}, `Pro: €${billing.plans.pro.priceEur} · raises the workspace cap to ${usd(billing.plans.pro.workspaceUsd)}. Paid via Mollie test mode, granted only after MAIAM verifies the payment with Mollie.`),
        h('button', { class: 'button accent', disabled: billing.mollie !== 'test', onclick: upgrade }, 'Upgrade'))
      : h('div', { class: 'upgrade' }, h('p', {}, 'Pro is active. The payment was verified with Mollie before the cap changed.')));
}

async function upgrade(event) {
  event.currentTarget.disabled = true;
  try {
    const { checkoutUrl } = await api('POST', '/api/billing/checkout');
    window.location.href = checkoutUrl;
  } catch (error) {
    toast(error.message);
    event.currentTarget.disabled = false;
  }
}

function describe(event) {
  const p = event.payload ?? {};
  switch (event.type) {
    case 'policy_evaluated': return `${p.tool} → ${decisionLabel[p.decision]}`;
    case 'usage_reconciled': return `${p.provider} · ${p.providerUsage.inputTokens}+${p.providerUsage.outputTokens} tokens · est. ${usd(p.estimateMicros / 1e6)}`;
    case 'usage_reserved': return `held ${usd(p.reservedMicros / 1e6)} before dispatch`;
    default: return p.reason ?? p.tool ?? p.status ?? (p.cascade?.length ? `also cut off: ${p.cascade.join(', ')}` : '');
  }
}

function renderLedger(state) {
  $('ledger').replaceChildren(...state.ledger.events.map((event) => h('li', { class: eventTone[event.type] ?? '' },
    h('strong', {}, event.type.replaceAll('_', ' ')),
    h('span', {}, [event.agentId ?? event.actor, describe(event)].filter(Boolean).join(' · ')),
    h('code', {}, `#${event.sequence} ${event.eventHash.slice(0, 10)} ← ${event.previousHash?.slice(0, 10) ?? 'genesis'} · ${time(event.occurredAt)}`))));
}

async function refresh() {
  try {
    const state = await api('GET', '/api/state');
    renderPills(state);
    renderNav(state);
    renderJourney(state);
    renderStats(state);
    renderGate(state);
    renderFeed(state);
    renderAgents(state);
    renderSpend(state);
    renderLedger(state);
  } catch (error) {
    toast(error.message.includes('Owner session') ? 'Sign in with the owner link printed in the server terminal.' : `Control plane unreachable: ${error.message}`);
  }
}

if (new URLSearchParams(location.search).get('billing') === 'return') {
  history.replaceState(null, '', '/');
  api('POST', '/api/billing/sync')
    .then(({ plan }) => toast(plan === 'pro' ? 'Payment verified with Mollie. Pro is active.' : 'Payment not confirmed by Mollie yet.'))
    .catch((error) => toast(error.message))
    .finally(refresh);
}

// Pages: plain hash routing, no framework.
const pages = ['overview', 'approvals', 'agents', 'spend', 'evidence'];
function currentPage() {
  const page = location.hash.slice(1);
  return pages.includes(page) ? page : 'overview';
}
function showPage() {
  const page = currentPage();
  document.querySelectorAll('[data-page]').forEach((node) => { node.hidden = node.dataset.page !== page; });
  document.querySelectorAll('[data-nav]').forEach((node) => node.classList.toggle('active', node.dataset.nav === page));
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', showPage);
showPage();

refresh();
setInterval(refresh, 1000);
