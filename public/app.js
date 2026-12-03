// Presentation only. Every decision shown here was made and enforced by the server.
import { checkSummary, connectorCatalog, needsAttention, slackChecks, slackErrors, STALE_HOURS } from './connections.js';
import { boardBucket, boardCounts, boardLabels, stepStatusLabels } from './offboarding.js';

const $ = (id) => document.getElementById(id);
const usd = (value) => `$${value.toFixed(value < 1 ? 4 : 2)}`;
const time = (iso) => new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
const decisionLabel = { allow: 'Allowed', approval_required: 'Needs approval', block: 'Blocked' };
const outcomeNote = { allow: 'Runs immediately', approval_required: 'Waits for your approval', block: 'Never delegated to agents' };
const riskRank = { low: 0, high: 1, critical: 2 };
const eventTone = {
  agent_suspended: 'bad', approval_granted: 'good', approval_rejected: 'bad', auth_failed: 'bad', budget_blocked: 'bad',
  delegation_refused: 'bad', entitlement_granted: 'good', execution_refused: 'bad', execution_succeeded: 'good', tool_revoked: 'bad'
};

// Tiny element helpers: text is always set via textContent/text nodes, never parsed as HTML.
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

const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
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

async function api(method, path, body) {
  const response = await fetch(path, { body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' }, method });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error ?? `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

let latest = null;

function enterMaiam() {
  const welcome = $('welcome');
  welcome.classList.add('leaving');
  window.setTimeout(() => { welcome.hidden = true; }, 260);
  if (!location.hash) location.hash = '#overview';
}

$('welcome').addEventListener('click', enterMaiam);

const act = (method, path, message, body) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await api(method, path, body);
    if (message) toast(message);
  } catch (error) {
    toast(error.message);
  }
  await refresh();
};

const agentName = (state, id) => state.agents.find((a) => a.agentId === id)?.displayName ?? id;
const isPending = (d) => d.status === 'pending_approval' && !d.expired;

/* ---------- chrome ---------- */

function renderChrome(state) {
  const modelLabel = state.llmMode === 'openai' ? 'OpenAI' : 'Model usage';
  $('pills').replaceChildren(
    h('span', { class: 'pill' }, h('span', { class: `dot ${state.llmMode === 'openai' ? 'ok' : 'warn'}` }), modelLabel, ' ', h('b', {}, state.llmMode === 'openai' ? 'connected' : 'simulated')),
    h('span', { class: 'pill' }, h('span', { class: `dot ${state.billing.mollie === 'test' ? 'ok' : 'warn'}` }), 'Mollie ', h('b', {}, state.billing.mollie === 'test' ? 'test mode' : 'not connected')),
    h('span', { class: 'pill' }, h('span', { class: `dot ${state.ledger.verified ? 'ok' : 'bad'}` }), 'Audit chain ', h('b', {}, state.ledger.verified ? 'verified' : 'BROKEN')));
  $('side-foot').replaceChildren(h('span', {}, 'Signed in as ', h('b', {}, 'workspace_owner')), h('span', {}, `Policy ${state.policyVersion}`));

  const pending = state.decisions.filter(isPending).length;
  $('nav-pending').hidden = pending === 0;
  $('nav-pending').textContent = String(pending);
  if (pending > lastPending && currentPage() !== 'approvals' && currentPage() !== 'agents') toast('A high-risk action is waiting for you in Approvals.');
  lastPending = pending;
}
let lastPending = 0;

/* ---------- agent overview ---------- */

// Demo checklist: each item is proven by real audit events or decisions, never by the UI.
const journey = [
  ['Agent registered with an accountable owner', (t) => t.has('agent_registered')],
  ['Low-risk read allowed and run', (t, ds) => ds.some((d) => d.tool === 'crm.lookup' && d.executed)],
  ['Model cost held first, then settled', (t) => t.has('usage_reconciled')],
  ['Risky email waited for the owner', (t) => t.has('approval_granted') || t.has('approval_rejected')],
  ['Swapped recipient refused', (t, ds, all) => all.some((e) => e.type === 'execution_refused' && /differs/.test(e.payload.reason))],
  ['Replayed approval refused', (t, ds, all) => all.some((e) => e.type === 'execution_refused' && /already used/.test(e.payload.reason))],
  ['Critical refund blocked', (t, ds) => ds.some((d) => d.tool === 'payments.refund' && d.decision === 'block')],
  ['Undeclared tool blocked', (t, ds) => ds.some((d) => /not declared/.test(d.reason))],
  ['Runaway model cost stopped', (t) => t.has('budget_blocked')],
  ['Sub-agent privilege grab refused', (t) => t.has('delegation_refused')],
  ['Kill switch cut off the family', (t, ds, all) => all.some((e) => e.type === 'agent_suspended' && e.payload.cascade?.length)],
  ['Audit chain verified end to end', (t, ds, all, state) => state.ledger.verified && all.length > 1]
];

function renderStats(state) {
  const pending = state.decisions.filter(isPending).length;
  const blocked = state.decisions.filter((d) => d.decision === 'block').length;
  const active = state.agents.filter((a) => a.status === 'active').length;
  const stat = (label, value, note, attention) => h('div', { class: `stat${attention ? ' attention' : ''}` }, h('span', {}, label), h('strong', {}, String(value)), h('small', {}, note));
  $('stats').replaceChildren(
    stat('Active agents', `${active}/${state.agents.length}`, 'each with one owner'),
    stat('Waiting for you', pending, pending ? 'needs a decision' : 'all clear', pending > 0),
    stat('Blocked actions', blocked, 'never reached a tool'),
    stat('Spend', usd(state.budget.committedUsd), 'MAIAM estimate'));
}

function renderJourney(state) {
  const all = state.ledger.events;
  const types = new Set(all.map((e) => e.type));
  const results = journey.map(([label, proven]) => [label, proven(types, state.decisions, all, state)]);
  $('journey-count').textContent = `${results.filter(([, done]) => done).length}/${results.length}`;
  $('journey').replaceChildren(...results.map(([label, done], index) => h('li', { class: done ? 'done' : '' }, h('i', {}, done ? '✓' : String(index + 1)), label)));
}

/* ---------- requests (agent overview + approvals) ---------- */

function countdown(expiresAt) {
  const seconds = Math.max(0, Math.round((Date.parse(expiresAt) - Date.now()) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const gateKeys = {};
function renderRequests(containerId, state) {
  const container = $(containerId);
  const pending = state.decisions.filter(isPending);
  const key = pending.map((d) => d.decisionId).join();
  if (gateKeys[containerId] === key) {
    // Same requests as last tick: only tick the countdowns, so buttons and animations stay put.
    container.querySelectorAll('[data-expires]').forEach((node) => { node.textContent = countdown(node.dataset.expires); });
    return;
  }
  gateKeys[containerId] = key;

  if (!pending.length) {
    container.replaceChildren(h('div', { class: 'empty' },
      h('img', { alt: '', src: '/assets/maiam-sentinel.png' }),
      h('div', {}, h('strong', {}, 'Nothing at the gate.'), 'High-risk actions from your agents wait here for you.')));
    return;
  }
  container.replaceChildren(...pending.map((d) => h('article', { class: 'request' },
    h('div', { class: 'request-top' },
      h('strong', {}, `${agentName(state, d.agentId)} wants to run `, h('code', {}, d.tool)),
      h('span', { class: `chip ${d.risk}` }, `${d.risk} risk`)),
    h('dl', { class: 'args' }, ...Object.entries(d.args).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, typeof v === 'string' ? v : JSON.stringify(v))))),
    h('p', { class: 'reason-line' }, d.reason),
    h('div', { class: 'request-foot' },
      h('span', { class: 'meta mono' }, `digest ${d.actionDigest.slice(0, 12)}… · expires in `, h('span', { 'data-expires': d.expiresAt }, countdown(d.expiresAt))),
      h('div', { class: 'actions' },
        h('button', { class: 'button ghost small', onclick: act('POST', `/api/decisions/${d.decisionId}/reject`, 'Rejected. The agent cannot run it.') }, 'Reject'),
        h('button', { class: 'button approve small', onclick: act('POST', `/api/decisions/${d.decisionId}/approve`, 'Approved for this exact request, one run.') }, 'Approve exact request'))))));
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
  if (!state.decisions.length) {
    $('feed').replaceChildren(h('tr', {}, h('td', { colspan: 6, class: 'reason' }, 'No agent has asked for anything yet.')));
    return;
  }
  $('feed').replaceChildren(...state.decisions.map((d) => h('tr', { title: d.reason },
    h('td', { class: 'mono' }, time(d.createdAt)),
    h('td', {}, agentName(state, d.agentId)),
    h('td', {}, h('code', {}, d.tool)),
    h('td', {}, h('span', { class: `chip ${d.risk}` }, d.risk)),
    h('td', {}, h('span', { class: `badge ${d.decision}` }, decisionLabel[d.decision])),
    h('td', { class: 'reason' }, outcome(d)))));
}

/* ---------- audit events ---------- */

function describe(event) {
  const p = event.payload ?? {};
  switch (event.type) {
    case 'policy_evaluated': return `${p.tool} → ${decisionLabel[p.decision]}`;
    case 'usage_reconciled': return `${p.provider} · ${p.providerUsage.inputTokens}+${p.providerUsage.outputTokens} tokens · est. ${usd(p.estimateMicros / 1e6)}`;
    case 'usage_reserved': return `held ${usd(p.reservedMicros / 1e6)} before dispatch`;
    case 'tool_granted': return `${p.tool} granted`;
    case 'tool_revoked': return `${p.tool} revoked${p.cascade?.length ? `, also from ${p.cascade.join(', ')}` : ''}`;
    default: return p.reason ?? p.tool ?? p.status ?? (p.cascade?.length ? `also cut off: ${p.cascade.join(', ')}` : '');
  }
}

function eventRow(event, withHashes) {
  return h('li', { class: eventTone[event.type] ?? '' },
    h('div', {},
      h('strong', {}, event.type.replaceAll('_', ' ')),
      h('span', { class: 'detail' }, [event.agentId ?? event.actor, describe(event)].filter(Boolean).join(' · ')),
      withHashes ? h('code', { class: 'hashes' }, `#${event.sequence}  ${event.eventHash.slice(0, 12)} ← ${event.previousHash?.slice(0, 12) ?? 'genesis'}`) : null),
    h('span', { class: 'when' }, time(event.occurredAt)));
}

function renderActivity(state) {
  const events = state.ledger.events.slice(0, 8);
  $('ov-activity').replaceChildren(...(events.length ? events.map((e) => eventRow(e, false)) : [h('li', { class: 'none' }, 'Nothing has happened yet.')]));
}

let filterAgents = '';
function renderLedger(state) {
  $('ledger-banner').replaceChildren(
    h('span', { class: `dot ${state.ledger.verified ? 'ok' : 'bad'}` }),
    state.ledger.verified ? `Chain verified · ${state.ledger.length} events` : 'Chain verification FAILED');
  $('ledger-banner').className = `banner${state.ledger.verified ? '' : ' bad'}`;

  const select = $('ledger-filter');
  const ids = state.agents.map((a) => a.agentId).join();
  if (ids !== filterAgents) {
    filterAgents = ids;
    const current = select.value;
    select.replaceChildren(h('option', { value: '' }, 'All agents'), ...state.agents.map((a) => h('option', { value: a.agentId }, a.displayName)));
    select.value = current;
  }
  const events = state.ledger.events.filter((e) => !select.value || e.agentId === select.value);
  $('ledger').replaceChildren(...(events.length ? events.map((e) => eventRow(e, true)) : [h('li', { class: 'none' }, 'No events match.')]));
}

/* ---------- access map ---------- */

const L = { agentH: 62, agentW: 190, ownerH: 64, ownerW: 150, ownerX: 24, agentX: 250, toolX: 640, toolW: 150, toolH: 46, rowH: 92, toolGap: 62, top: 44 };
let selected = null; // { type: 'agent' | 'tool', id }
let lastAccessSig = null;

const clip = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const curve = (x1, y1, x2, y2) => `M ${x1} ${y1} C ${x1 + 90} ${y1}, ${x2 - 90} ${y2}, ${x2} ${y2}`;

function agentOrder(agents) {
  const ordered = [];
  const visit = (parentId, depth) => agents.filter((a) => (a.parentId ?? null) === parentId).forEach((a) => { ordered.push({ ...a, depth }); visit(a.agentId, depth + 1); });
  visit(null, 0);
  return ordered;
}

function accessSignature(state) {
  return JSON.stringify([
    state.agents.map((a) => [a.agentId, a.displayName, a.status, a.parentId, a.tools.map((t) => t.tool).join(), Math.round(a.budget.committedUsd * 1e6)]),
    state.tools.map((t) => t.tool + t.outcome), selected]);
}

function renderMap(state) {
  const agents = agentOrder(state.agents);
  const tools = [...state.tools].sort((a, b) => riskRank[a.risk] - riskRank[b.risk] || a.tool.localeCompare(b.tool));
  const height = Math.max(agents.length * L.rowH, tools.length * L.toolGap) + L.top + 20;
  const apos = new Map(agents.map((a, i) => [a.agentId, { x: L.agentX + a.depth * 26, y: L.top + i * L.rowH }]));
  const tpos = new Map(tools.map((t, i) => [t.tool, { x: L.toolX, y: L.top + i * L.toolGap }]));
  const rootYs = agents.filter((a) => !a.parentId).map((a) => apos.get(a.agentId).y + L.agentH / 2);
  const ownerY = (rootYs.length ? (Math.min(...rootYs) + Math.max(...rootYs)) / 2 : height / 2) - L.ownerH / 2;

  const edges = [];
  for (const a of agents) {
    const p = apos.get(a.agentId);
    const off = a.status !== 'active';
    if (!a.parentId) {
      edges.push(s('path', { class: 'edge hier', 'data-agent': a.agentId, d: curve(L.ownerX + L.ownerW, ownerY + L.ownerH / 2, p.x, p.y + L.agentH / 2) }));
    } else {
      const parent = apos.get(a.parentId);
      edges.push(s('path', { class: 'edge hier', 'data-agent': a.agentId, 'data-parent': a.parentId, d: `M ${parent.x + 24} ${parent.y + L.agentH} V ${p.y + L.agentH / 2} H ${p.x}` }));
    }
    for (const t of a.tools) {
      const q = tpos.get(t.tool);
      if (!q) continue;
      edges.push(s('path', { class: `edge ${off ? 'off' : t.outcome}`, 'data-agent': a.agentId, 'data-tool': t.tool, d: curve(p.x + L.agentW, p.y + L.agentH / 2, q.x, q.y + L.toolH / 2) }));
    }
  }

  const nodes = [];
  nodes.push(s('g', { class: 'node owner', 'data-type': 'owner', 'data-id': 'owner', tabindex: '-1' },
    s('rect', { class: 'box', height: L.ownerH, rx: 12, width: L.ownerW, x: L.ownerX, y: ownerY }),
    s('text', { class: 't-name', x: L.ownerX + 14, y: ownerY + 27 }, 'Owner'),
    s('text', { class: 't-sub', x: L.ownerX + 14, y: ownerY + 45 }, 'workspace_owner')));

  for (const a of agents) {
    const p = apos.get(a.agentId);
    const spent = a.budget.committedUsd + a.budget.reservedUsd;
    const pct = Math.min(1, spent / a.budget.limitUsd);
    const off = a.status !== 'active';
    const pick = () => select({ type: 'agent', id: a.agentId });
    nodes.push(s('g', {
      'aria-label': `${a.displayName}, ${off ? 'suspended' : 'active'}. Select to manage access.`, class: `node agent${off ? ' suspended' : ''}`, 'data-id': a.agentId, 'data-type': 'agent', role: 'button', tabindex: '0',
      onclick: pick, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } }
    },
      s('rect', { class: 'box', height: L.agentH, rx: 12, width: L.agentW, x: p.x, y: p.y }),
      s('circle', { cx: p.x + 16, cy: p.y + 20, fill: off ? 'var(--block)' : 'var(--allow)', r: 4 }),
      s('text', { class: 't-name', x: p.x + 28, y: p.y + 24 }, clip(a.displayName, 20)),
      s('text', { class: 't-sub', x: p.x + 14, y: p.y + 41 }, clip(a.agentId, 24)),
      s('rect', { class: 'track', height: 4, rx: 2, width: L.agentW - 28, x: p.x + 14, y: p.y + 50 }),
      s('rect', { class: 'fill', height: 4, rx: 2, width: Math.max(0, (L.agentW - 28) * pct), x: p.x + 14, y: p.y + 50 })));
  }

  for (const t of tools) {
    const q = tpos.get(t.tool);
    const pick = () => select({ type: 'tool', id: t.tool });
    nodes.push(s('g', {
      'aria-label': `${t.tool}, ${t.risk} risk, policy ${decisionLabel[t.outcome]}. Select to see who holds it.`, class: 'node tool', 'data-id': t.tool, 'data-type': 'tool', role: 'button', tabindex: '0',
      onclick: pick, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } }
    },
      s('rect', { class: 'box', height: L.toolH, rx: 10, width: L.toolW, x: q.x, y: q.y }),
      s('rect', { class: `stripe ${t.outcome}`, height: L.toolH - 16, rx: 2, width: 4, x: q.x + 8, y: q.y + 8 }),
      s('text', { class: 't-name', x: q.x + 20, y: q.y + 20 }, clip(t.tool, 17)),
      s('text', { class: 't-sub', x: q.x + 20, y: q.y + 35 }, `${t.risk} risk`)));
  }

  const svg = s('svg', { class: 'map', role: 'group', 'aria-label': 'Access map: owner, agents and the tools they can use', viewBox: `0 0 800 ${height}` },
    s('text', { class: 't-head', x: L.ownerX, y: 22 }, 'OWNER'),
    s('text', { class: 't-head', x: L.agentX, y: 22 }, 'AGENTS'),
    s('text', { class: 't-head', x: L.toolX, y: 22 }, 'TOOLS · BY RISK'),
    ...edges, ...nodes);
  $('map-wrap').replaceChildren(svg);
}

function applySelection() {
  const svg = $('map-wrap').firstElementChild;
  if (!svg) return;
  svg.querySelectorAll('.node').forEach((n) => n.classList.toggle('selected', !!selected && n.dataset.type === selected.type && n.dataset.id === selected.id));
  svg.querySelectorAll('.edge').forEach((e) => {
    const hl = !!selected && (selected.type === 'agent' ? e.dataset.agent === selected.id || e.dataset.parent === selected.id : e.dataset.tool === selected.id);
    e.classList.toggle('hl', hl);
    e.classList.toggle('dim', !!selected && !hl);
  });
}

function select(next) {
  selected = next;
  applySelection();
  renderInspector(latest);
  lastAccessSig = accessSignature(latest);
}

function toggleTool(agent, tool, enabled) {
  return async (event) => {
    event.currentTarget.disabled = true;
    try {
      await api('POST', `/api/agents/${agent.agentId}/tools`, { enabled, tool });
      toast(`${tool} ${enabled ? 'granted to' : 'revoked from'} ${agent.displayName}.`);
    } catch (error) {
      toast(error.message);
    }
    await refresh();
  };
}

function renderInspector(state) {
  const box = $('inspector');
  if (selected?.type === 'tool') {
    const tool = state.tools.find((t) => t.tool === selected.id);
    if (!tool) { selected = null; return renderInspector(state); }
    const holders = state.agents.filter((a) => a.tools.some((t) => t.tool === tool.tool));
    box.replaceChildren(
      h('div', { class: 'insp-head' }, h('div', {}, h('h2', {}, tool.tool), h('span', { class: 'mono' }, tool.label)), h('span', { class: `badge ${tool.outcome}` }, decisionLabel[tool.outcome])),
      h('div', { class: 'insp-section' }, h('h3', {}, 'Policy'),
        h('p', { class: 'hint' }, `${tool.risk.toUpperCase()} risk. ${outcomeNote[tool.outcome]}. Risk is set by the server catalogue, so an agent can never change it.`)),
      h('div', { class: 'insp-section' }, h('h3', {}, `Held by ${holders.length} agent${holders.length === 1 ? '' : 's'}`),
        ...(holders.length ? holders.map((a) => h('div', { class: 'access-row' }, h('span', { class: 'name' }, a.displayName), h('span', { class: 'sub mono' }, a.agentId))) : [h('p', { class: 'hint' }, 'No agent holds this tool.')])));
    return undefined;
  }

  const agent = state.agents.find((a) => a.agentId === selected?.id) ?? agentOrder(state.agents)[0];
  if (!agent) { box.replaceChildren(h('p', { class: 'hint' }, 'No agents yet.')); return undefined; }
  if (selected?.type !== 'agent' || selected.id !== agent.agentId) selected = { type: 'agent', id: agent.agentId };

  const parent = agent.parentId ? state.agents.find((a) => a.agentId === agent.parentId) : null;
  const held = new Set(agent.tools.map((t) => t.tool));
  const spent = agent.budget.committedUsd + agent.budget.reservedUsd;
  const pct = Math.min(100, (spent / agent.budget.limitUsd) * 100);
  const off = agent.status !== 'active';

  const rows = [...state.tools].sort((a, b) => riskRank[a.risk] - riskRank[b.risk] || a.tool.localeCompare(b.tool)).map((t) => {
    const has = held.has(t.tool);
    const blockedByParent = !!parent && !parent.tools.some((pt) => pt.tool === t.tool);
    const mine = agent.tools.find((x) => x.tool === t.tool);
    return h('div', { class: 'access-row' },
      h('span', { class: 'name mono' }, t.tool),
      h('span', { class: 'sub' }, has ? `${t.label} · ${outcomeNote[mine.outcome]}` : blockedByParent ? 'Parent does not hold this tool' : `${t.label} · not declared`),
      h('span', { class: 'right' },
        h('span', { class: `badge ${has ? mine.outcome : 'none'}` }, has ? decisionLabel[mine.outcome] : 'Not declared'),
        h('button', { 'aria-checked': String(has), 'aria-label': `${has ? 'Revoke' : 'Grant'} ${t.tool} for ${agent.displayName}`, class: 'switch', disabled: !has && blockedByParent, onclick: toggleTool(agent, t.tool, !has), role: 'switch', type: 'button' })));
  });

  box.replaceChildren(
    h('div', { class: 'insp-head' },
      h('div', {}, h('h2', {}, agent.displayName), h('span', { class: 'mono' }, agent.agentId)),
      h('span', { class: `badge ${off ? 'block' : 'allow'}` }, off ? 'Suspended' : 'Active')),
    h('p', { class: 'hint', style: 'margin-top:8px' }, parent ? `Sub-agent of ${parent.displayName}. It can never hold more than its parent.` : `Owned by ${agent.ownerId}. Approvals for this agent come to you.`),
    h('p', { class: 'source-line mono' }, `framework: ${agent.framework ?? 'custom'} · identity: server-verified key`),
    h('div', { class: 'insp-section' }, h('h3', {}, 'Budget'),
      h('div', { class: 'sources' }, h('div', {}, h('span', {}, 'Used (MAIAM estimate)'), h('strong', { class: 'mono' }, usd(spent))), h('div', {}, h('span', {}, 'Cap'), h('strong', { class: 'mono' }, usd(agent.budget.limitUsd)))),
      h('div', { class: `bar${pct > 90 ? ' bad' : pct > 70 ? ' warn' : ''}` }, h('span', { style: `width:${pct}%` }))),
    h('div', { class: 'insp-section' }, h('h3', {}, 'Access'), ...rows),
    h('div', { class: 'insp-actions' },
      off
        ? h('button', { class: 'button ghost block', onclick: act('POST', `/api/agents/${agent.agentId}/resume`, `${agent.displayName} resumed.`) }, 'Resume agent')
        : h('button', { class: 'button danger block', onclick: act('POST', `/api/agents/${agent.agentId}/suspend`, `${agent.displayName} and its sub-agents are cut off.`) }, 'Kill switch')));
  return undefined;
}

function renderAccess(state) {
  const sig = accessSignature(state);
  if (sig === lastAccessSig) return;
  if (!selected) selected = { type: 'agent', id: agentOrder(state.agents)[0]?.agentId };
  renderMap(state);
  applySelection();
  renderInspector(state);
  lastAccessSig = accessSignature(state);
}

/* ---------- spend ---------- */

function renderSpend(state) {
  const { budget, billing } = state;
  const plan = billing.plans[billing.plan];
  const providerSource = state.llmMode === 'openai' ? 'OpenAI response usage via MAIAM' : 'MAIAM simulator (not provider billing)';
  $('plan-tag').textContent = `${plan.label} plan`;
  const pct = Math.min(100, ((budget.committedUsd + budget.reservedUsd) / budget.limitUsd) * 100);
  $('spend-summary').replaceChildren(
    h('div', { class: 'big' }, usd(budget.committedUsd), h('small', {}, ` of ${usd(budget.limitUsd)} cap`)),
    h('div', { class: `bar${pct > 90 ? ' bad' : pct > 70 ? ' warn' : ''}` }, h('span', { style: `width:${pct}%` })),
    h('div', { class: 'sources' },
      h('div', {}, h('span', {}, 'Usage source'), h('strong', { class: 'mono' }, providerSource)),
      h('div', {}, h('span', {}, 'Provider-reported tokens'), h('strong', { class: 'mono' }, `${budget.providerReported.inputTokens} in · ${budget.providerReported.outputTokens} out`)),
      h('div', {}, h('span', {}, 'MAIAM estimate'), h('strong', { class: 'mono' }, usd(budget.committedUsd))),
      h('div', {}, h('span', {}, 'Held for in-flight calls'), h('strong', { class: 'mono' }, usd(budget.reservedUsd))),
      h('div', {}, h('span', {}, 'Rate card'), h('span', { class: 'mono' }, budget.rateCardVersion))),
    h('p', { class: 'note' }, state.llmMode === 'openai'
      ? 'The estimate is not an invoice. It prices usage reported in OpenAI responses that passed through MAIAM. '
      : 'No provider account is connected. These figures come from MAIAM’s local simulator and are not a provider invoice. ', h('a', { class: 'link', href: '#plans' }, 'Raise the cap →')));

  $('spend-agents').replaceChildren(h('div', { class: 'agent-spend' }, ...agentOrder(state.agents).map((a) => {
    const spent = a.budget.committedUsd + a.budget.reservedUsd;
    const p = Math.min(100, (spent / a.budget.limitUsd) * 100);
    return h('div', {}, h('div', { class: 'row' }, h('strong', {}, `${a.parentId ? '↳ ' : ''}${a.displayName}`), h('small', { class: 'mono' }, `${usd(spent)} / ${usd(a.budget.limitUsd)}`)),
      h('div', { class: `bar${p > 90 ? ' bad' : p > 70 ? ' warn' : ''}` }, h('span', { style: `width:${p}%` })));
  })));
}

/* ---------- plans ---------- */

const included = [
  ['Agent identity', ['A unique key per agent, stored hashed', 'One accountable owner per agent', 'Suspend and resume with a cascading kill switch', 'Sub-agents inherit a subset of tools only']],
  ['Policy and approvals', ['Allow, needs approval or block, decided on the server', 'Risk set by MAIAM, never by the agent', 'Approval bound to the exact action, single use, expires in 5 minutes', 'Owner can grant or revoke any tool at any time']],
  ['Cost control', ['Per-agent and workspace spend caps', 'Worst case is held before the model call', 'Provider-reported usage and MAIAM estimate kept apart', 'Versioned rate card']],
  ['Audit log', ['Every decision, approval, execution, refusal, budget and payment event', 'Hash-linked chain you can verify at any time', 'Filter by agent, export as JSON', 'Correlation ID ties each action together'], ],
  ['Planned, not built yet', ['Persistent storage (today it lives in memory)', 'Single sign-on and multiple owners', 'A second model provider and MCP gateway mode', 'Cost optimization: model routing and spend anomaly alerts']]
];

function renderPlans(state) {
  const { billing } = state;
  const proActive = billing.plan === 'pro';
  const pro = billing.plans.pro;
  const free = billing.plans.free;

  const upgrade = proActive
    ? h('button', { class: 'button ghost block', disabled: true }, 'Current plan')
    : h('button', { class: 'button accent block', disabled: billing.mollie !== 'test', onclick: upgradeNow }, 'Upgrade with Mollie (test mode)');

  $('plans').replaceChildren(
    h('article', { class: `plan${proActive ? '' : ' current'}` },
      h('h2', {}, free.label),
      h('div', { class: 'price' }, '€0', h('small', {}, ' /month')),
      h('p', {}, 'Everything below, with a small spend cap for trying MAIAM.'),
      h('ul', {}, h('li', {}, `${usd(free.workspaceUsd)} workspace spend cap`), h('li', {}, 'All identity, policy and audit features'), h('li', {}, 'Simulated model when no OpenAI key is set')),
      proActive ? h('button', { class: 'button ghost block', disabled: true }, 'Included') : h('button', { class: 'button ghost block', disabled: true }, 'Current plan')),
    h('article', { class: `plan${proActive ? ' current' : ''}` },
      h('h2', {}, pro.label, ' ', h('span', { class: 'tag' }, 'Test mode')),
      h('div', { class: 'price' }, `€${pro.priceEur}`, h('small', {}, ' /month')),
      h('p', {}, 'More headroom for real agent work. Checked out through Mollie.'),
      h('ul', {}, h('li', {}, `${usd(pro.workspaceUsd)} workspace spend cap`), h('li', {}, 'Everything in Free'), h('li', {}, 'Granted only after MAIAM verifies the payment with Mollie')),
      upgrade,
      billing.mollie === 'test' ? null : h('p', {}, 'Add a Mollie test key (MOLLIE_TEST_API_KEY=test_…) to enable checkout. Live keys are refused.')),
    h('article', { class: 'plan later' },
      h('h2', {}, 'Team'),
      h('div', { class: 'price' }, 'Per agent'),
      h('p', {}, 'Planned. Pricing that grows with the number of agents you govern.'),
      h('ul', {}, h('li', {}, 'Multiple owners and roles'), h('li', {}, 'Persistent audit storage'), h('li', {}, 'SSO')),
      h('button', { class: 'button ghost block', disabled: true }, 'Not available yet')));

  $('features').replaceChildren(...included.map(([title, items]) => h('div', { class: title.startsWith('Planned') ? 'planned' : '' }, h('h3', {}, title), h('ul', {}, ...items.map((item) => h('li', {}, item))))));
}

async function upgradeNow(event) {
  event.currentTarget.disabled = true;
  try {
    const { checkoutUrl } = await api('POST', '/api/billing/checkout');
    window.location.href = checkoutUrl;
  } catch (error) {
    toast(error.message);
    event.currentTarget.disabled = false;
  }
}

/* ---------- workforce identity preview ---------- */

const workforceExample = {
  dateFormat: 'dmy',
  hrFields: { department: 'dept' },
  departmentAliases: { 'Sales - EMEA': 'Sales EMEA', sales_emea: 'Sales EMEA', 'S-EMEA': 'Sales EMEA' },
  people: [
    { id: 'hr-01', fullName: 'Morgan Lee', email: 'morgan@example.test', dept: 'Sales - EMEA', employmentStatus: 'leaver', endDate: '20/11/2026' },
    { id: 'hr-02', firstName: 'Avery', lastName: 'Chen', email: 'avery@example.test', aliases: ['avery.old@example.test'], dept: 'S-EMEA', managerEmail: 'morgan@example.test', startDate: '17/03/2025' },
    { id: 'hr-03', fullName: 'Sam Rowan', email: 'shared@example.test', dept: 'Engineering' },
    { id: 'hr-04', fullName: 'Robin Avery', email: 'robin@example.test', aliases: ['shared@example.test'], dept: 'Operations' }
  ],
  accounts: [
    { connection: 'Slack test workspace', id: 'U01', email: 'avery.old@example.test', department: 'Operations' },
    { connection: 'Slack test workspace', id: 'U02', email: 'shared@example.test' },
    { connection: 'Slack test workspace', id: 'U03' },
    { connection: 'Slack test workspace', id: 'U04', email: 'morgan@example.test', department: 'sales_emea', status: 'active' }
  ]
};

function previewTable(title, columns, rows) {
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, title)),
    rows.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, columns.map((label) => h('th', { scope: 'col' }, label)))),
      h('tbody', {}, rows.map((row) => h('tr', {}, row.map((value) => h('td', {}, value ?? '—'))))))) :
      h('p', { class: 'card-body hint' }, 'No rows in this source.'));
}

const offboardingStatusLabels = {
  awaiting_removal: 'Awaiting removal', awaiting_verification: 'Awaiting verification',
  provider_verified: 'Verified removed', still_active: 'Still active after task'
};

const offboardingReadbackNotes = {
  sync_in_progress: 'Wait for the Slack sync in Connections to finish, then check again.',
  disconnected: 'Reconnect this task’s workspace in Connections, sync members, then check again.',
  wrong_workspace: 'Connect this task’s Slack workspace and sync members before checking again.',
  incomplete_sync: 'The Slack read was incomplete. Sync members in Connections and check again.',
  sync_failed: 'The Slack sync failed. Open Connections for details and retry.',
  no_sync: 'Sync members in Connections before checking again.',
  stale_sync: 'The last complete Slack read is out of date. Sync members and check again.',
  sync_before_task: 'Sync members in Connections after opening the task, then check again.',
  account_missing: 'The account was absent from the Slack read. Check access in Slack.',
  account_state_unconfirmed: 'Slack returned an inconclusive account state. Check access in Slack.'
};

function offboardingTaskRow(initialTask) {
  const details = h('div', { role: 'status' });
  const stepsBox = h('ol', { class: 'offboarding-steps', 'aria-label': 'Offboarding steps' });
  const feedback = h('div', { class: 'hint', role: 'status' });
  const timestamp = (iso) => h('time', { datetime: iso }, new Date(iso).toLocaleString());
  let task = initialTask;
  let working = false;

  const setBusy = (busy) => {
    working = busy;
    for (const button of actions.querySelectorAll('button')) {
      if (busy) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
  };

  const run = (operation, pending) => async () => {
    if (working) return;
    setBusy(true);
    feedback.textContent = pending;
    try {
      const { connection, accountId } = task;
      ({ task } = await api('POST', `/api/workforce/tasks/${operation}`, { connection, accountId }));
      if (operation === 'attest' && document.activeElement === attest) check.focus();
      render();
      feedback.textContent = '';
      await loadWorkforceTasks();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      setBusy(false);
    }
  };

  const runStep = (stepId, action, pending) => async (event) => {
    if (working) return;
    setBusy(true);
    feedback.textContent = pending;
    try {
      const { connection, accountId } = task;
      ({ task } = await api('POST', '/api/workforce/tasks/step', { connection, accountId, stepId, action }));
      if (action === 'retry' && event?.currentTarget instanceof HTMLElement) event.currentTarget.focus();
      render();
      feedback.textContent = '';
      await loadWorkforceTasks();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      setBusy(false);
    }
  };

  const check = h('button', { class: 'button ghost small', type: 'button',
    'aria-label': `Check Slack read for ${task.personName} (${task.accountId})`,
    onclick: run('readback', 'Checking the saved Slack read…') }, 'Check Slack read');
  const attest = h('button', { class: 'button ghost small', type: 'button',
    'aria-label': `Record owner confirmation of manual removal for ${task.personName} (${task.accountId})`,
    onclick: run('attest', 'Recording owner confirmation…') }, 'Record owner confirmation');
  const evidenceQuery = new URLSearchParams({ connection: task.connection, accountId: task.accountId });
  const download = h('a', { class: 'button ghost small', download: true,
    href: `/api/workforce/tasks/evidence?${evidenceQuery}`,
    'aria-label': `Download evidence for ${task.personName} (${task.accountId})` }, 'Download evidence');
  const actions = h('div', { class: 'offboarding-actions' }, check, attest, download, feedback);
  const person = h('div', {}, `${task.personName} · ${task.personId}`,
    h('details', { class: 'hint' }, h('summary', {}, 'Evidence reference'), h('code', {}, task.linkRef)));

  function renderSteps() {
    const steps = task.steps ?? [];
    stepsBox.replaceChildren(...steps.map((entry) => {
      const canRetry = entry.id === 'readback' && (entry.status === 'failed' || entry.status === 'unverified');
      const canManual = (entry.id === 'remove' && !task.ownerAttestation) ||
        ((entry.status === 'failed' || entry.status === 'unverified') && entry.id !== 'evidence');
      const rowActions = [];
      if (canRetry) {
        rowActions.push(h('button', {
          class: 'button ghost small', type: 'button',
          'aria-label': `Retry step ${entry.title}`,
          onclick: runStep(entry.id, 'retry', 'Retrying this step…')
        }, 'Retry step'));
      }
      if (canManual) {
        rowActions.push(h('button', {
          class: 'button ghost small', type: 'button',
          'aria-label': `Mark step ${entry.title} done manually`,
          onclick: runStep(entry.id, 'manual', 'Recording manual completion…')
        }, 'I did this manually'));
      }
      return h('li', { class: `offboarding-step status-${entry.status}`, 'data-step': entry.id },
        h('div', { class: 'offboarding-step-head' },
          h('strong', {}, entry.title),
          h('span', { class: `badge ${entry.status === 'verified' || entry.status === 'done' ? 'good' : entry.status === 'failed' || entry.status === 'unverified' ? 'bad' : 'neutral'}` },
            stepStatusLabels[entry.status] ?? entry.status)),
        entry.reason ? h('div', { class: 'hint' }, entry.reason) : null,
        entry.checkedAt ? h('div', { class: 'hint' }, 'Last check · ', timestamp(entry.checkedAt)) : null,
        rowActions.length ? h('div', { class: 'offboarding-step-actions' }, ...rowActions) : null);
    }));
  }

  function render() {
    const { readback, ownerAttestation } = task;
    attest.hidden = Boolean(ownerAttestation);
    const bucket = boardBucket(task);
    details.replaceChildren(
      h('strong', {}, offboardingStatusLabels[task.status] ?? task.status),
      h('div', { class: 'hint' }, `Board · ${boardLabels[bucket] ?? bucket}`));
    if (readback?.status === 'unavailable') {
      details.append(h('div', { class: 'hint' }, 'Slack read unavailable. ', offboardingReadbackNotes[readback.reason] ?? 'Check the Slack connection and try again.'));
      if (task.status === 'awaiting_removal') details.append(h('div', { class: 'hint' }, 'The workspace owner still needs to remove access in Slack.'));
    } else if (readback) {
      const observed = readback.status === 'provider_verified' ? 'Deactivated in Slack' : 'Active in Slack';
      details.append(h('div', { class: 'hint' }, `${observed} · `, timestamp(readback.observedAt)));
    } else {
      details.append(h('div', { class: 'hint' }, 'Sync members in Connections after the manual removal.'));
    }
    if (ownerAttestation) details.append(h('div', { class: 'hint' }, 'Owner confirmed removal · ', timestamp(ownerAttestation.confirmedAt)));
    renderSteps();
  }

  render();
  return [
    person, `${task.workspace.name} · ${task.accountId}`, 'Workspace owner',
    h('div', { class: 'offboarding-status' }, details, stepsBox),
    actions
  ];
}

let workforceTaskRequest = 0;
let workforceBoardFilter = null;
async function loadWorkforceTasks() {
  const request = ++workforceTaskRequest;
  const container = $('workforce-tasks');
  const board = $('offboarding-board');
  try {
    const payload = await api('GET', '/api/workforce/tasks');
    if (request !== workforceTaskRequest) return;
    const tasks = payload.tasks ?? [];
    const counts = payload.board ?? boardCounts(tasks);
    if (board) {
      board.replaceChildren(...['upcoming', 'ongoing', 'needs_attention', 'verified'].map((id) => {
        const selected = workforceBoardFilter === id;
        return h('button', {
          class: `board-tile${selected ? ' selected' : ''}`, type: 'button',
          'aria-pressed': selected ? 'true' : 'false',
          'data-board': id,
          onclick: () => {
            workforceBoardFilter = workforceBoardFilter === id ? null : id;
            loadWorkforceTasks();
          }
        }, h('strong', {}, String(counts[id] ?? 0)), h('span', {}, boardLabels[id]));
      }));
    }
    const visible = workforceBoardFilter ? tasks.filter((task) => boardBucket(task) === workforceBoardFilter) : tasks;
    container.replaceChildren(...(visible.length ? [previewTable('Offboarding tasks',
      ['Person', 'Account', 'Assigned to', 'Status', 'Actions'], visible.map(offboardingTaskRow))] :
      [h('p', { class: 'hint' }, tasks.length ? 'No tasks in this board filter.' : 'No offboarding tasks yet.')]));
  } catch (error) {
    if (request === workforceTaskRequest) container.textContent = error.message;
  }
}

function workforceLinkCell(account) {
  const savedLabel = (link, offboardingProposal) => {
    const agrees = account.status === 'suggested' && account.candidates[0]?.id === link.personId;
    const label = h('div', {}, h('span', { class: 'badge none' }, 'Link saved'),
      h('div', { class: 'hint' }, agrees ? `Roster ID ${link.personId}` : `Review saved link to roster ID ${link.personId}`));
    if (offboardingProposal) {
      const message = h('span', { class: 'hint', role: 'status' });
      const button = h('button', { class: 'button ghost small', type: 'button', onclick: async () => {
        button.disabled = true;
        message.textContent = 'Creating task…';
        try {
          await api('POST', '/api/workforce/tasks', { proposal: offboardingProposal });
          button.remove();
          message.textContent = 'Offboarding task created.';
          await loadWorkforceTasks();
        } catch (error) {
          message.textContent = error.message;
          button.disabled = error.status === 409;
        }
      } }, 'Create offboarding task');
      label.append(button, message);
    }
    return label;
  };
  if (account.savedLink) return savedLabel(account.savedLink, account.offboardingProposal);
  if (!account.linkProposal) return null;
  const candidate = account.candidates[0];
  const message = h('span', { class: 'hint', role: 'status' });
  const button = h('button', {
    class: 'button ghost small', type: 'button',
    'aria-label': `Confirm link for ${candidate.name} and ${account.id}`,
    onclick: async () => {
      if (button.disabled) return;
      button.disabled = true;
      message.textContent = 'Saving…';
      try {
        const { link, offboardingProposal } = await api('POST', '/api/workforce/links/confirm', { proposal: account.linkProposal });
        if (!result.isConnected) return;
        result.replaceChildren(savedLabel(link, offboardingProposal));
        $('workforce-status').textContent = `Link saved for ${candidate.name} and ${account.id}.`;
      } catch (error) {
        message.textContent = error.message;
        button.disabled = error.status === 409;
      }
    }
  }, 'Confirm link');
  const result = h('div', {}, button, message);
  return result;
}

function renderWorkforce({ people, accounts, slackRead }) {
  const showChange = (raw, value) => raw && raw !== value ? `${raw} → ${value ?? 'Unresolved'}` : value;
  const sourceValue = (observation) => observation.raw ?
    h('div', {}, showChange(observation.raw, observation.value), h('div', { class: 'hint' }, `HR roster · ${observation.field}`)) : null;
  const employmentLabels = { active: 'Active', leaver: 'Departed', on_leave: 'On leave', unknown: 'Unknown' };
  const accountLabels = { active: 'Active', deleted: 'Deactivated', invited: 'Invited', external: 'External', bot: 'Bot', profile_only: 'Profile only' };
  $('workforce-results').replaceChildren(
    ...(slackRead ? [h('p', { class: 'hint' }, `Slack read · ${slackRead.workspace.name} · `,
      h('time', { datetime: slackRead.observedAt }, new Date(slackRead.observedAt).toLocaleString()))] : []),
    previewTable('HR roster', ['Person', 'Department', 'Employment', 'Start date', 'End date', 'Manager', 'Needs attention'], people.map((person) => [
      `${person.name} · ${person.id}`, sourceValue(person.department),
      employmentLabels[person.employmentStatus?.value] ?? 'Unknown',
      sourceValue(person.startDate), person.endDate ? sourceValue(person.endDate) : null,
      person.manager ? h('div', {}, `${person.manager.name} `, h('span', { class: 'badge none' }, 'From roster')) :
        h('span', { class: 'badge none' }, 'Unknown'),
      person.issues.join(' ') || null
    ])),
    previewTable('App account matches', ['Account', 'Email', 'Result', 'People', 'Observed department', 'Needs attention', 'Identity link'], accounts.map((account) => [
      h('div', {}, `${account.connection} · ${account.id}`, h('div', { class: 'hint' },
        `${account.source === 'slack' ? 'Slack read' : 'Supplied'} · ${accountLabels[account.accountStatus] ?? 'Unknown'}`)), account.email || null,
      [account.status === 'suggested' ? 'Suggested' : 'Needs review', account.evidence].filter(Boolean).join(' · '),
      account.candidates.map((person) => `${person.name} · ${person.id}`).join(', ') +
        (account.candidateCount > account.candidates.length ? `, +${account.candidateCount - account.candidates.length} more` : '') || null,
      showChange(account.department.observed, account.department.normalized), account.issues.join(' ') || null, workforceLinkCell(account)
    ])));
  const suggested = accounts.filter((account) => account.status === 'suggested').length;
  $('workforce-status').textContent = `${people.length} people · ${suggested} suggested links · ${accounts.length - suggested} accounts need review`;
}

let workforcePreviewVersion = 0;
let selectedSlackRead = null;

function clearWorkforce() {
  workforcePreviewVersion += 1;
  $('workforce-results').replaceChildren();
  $('workforce-status').textContent = '';
}

function selectWorkforceSlackRead(read) {
  selectedSlackRead = read;
  $('workforce-slack-read').hidden = !read;
  $('workforce-slack-source').textContent = read ?
    `Selected Slack read · ${read.workspace.name} · ${new Date(read.observedAt).toLocaleString()}. Replaces supplied accounts for this connection.` : '';
  clearWorkforce();
}

function invalidateWorkforceSlackRead() {
  if (!selectedSlackRead?.ref) return;
  selectedSlackRead = { ...selectedSlackRead, ref: null };
  $('workforce-slack-source').textContent = 'Select a fresh Slack read from Connections, or use supplied accounts only.';
  clearWorkforce();
}

// The server refuses a preview when the selected Slack read changed or expired (a new sync, 24 hours, a restart).
// Pick up the newest read, or say plainly that a sync is needed, instead of leaving a dead read selected.
async function recoverSlackRead() {
  let message = 'No fresh Slack read is available. Sync members in Connections, then select the read again.';
  try {
    const state = await api('GET', '/api/workforce/slack');
    if (state.previewRef && state.snapshot) {
      selectWorkforceSlackRead({ ref: state.previewRef, workspace: state.snapshot.workspace, observedAt: state.snapshot.observedAt });
      message = 'The Slack read had changed, so nothing was previewed. The newest read is now selected. Preview again.';
    } else {
      invalidateWorkforceSlackRead();
    }
  } catch {
    invalidateWorkforceSlackRead();
  }
  $('workforce-status').textContent = message;
}

$('workforce-input').addEventListener('input', clearWorkforce);
$('workforce-clear-slack').addEventListener('click', () => {
  selectWorkforceSlackRead(null);
  $('workforce-input').focus();
});
$('workforce-example').addEventListener('click', () => {
  const example = selectedSlackRead ? { ...workforceExample, accounts: [] } : workforceExample;
  $('workforce-input').value = JSON.stringify(example, null, 2);
  clearWorkforce();
  $('workforce-input').focus();
});
$('workforce-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if ($('workforce-submit').disabled) return;
  if (selectedSlackRead && !selectedSlackRead.ref) {
    $('workforce-status').textContent = 'Select a fresh Slack read from Connections before previewing.';
    return;
  }
  clearWorkforce();
  const version = workforcePreviewVersion;
  let input;
  try {
    input = JSON.parse($('workforce-input').value);
  } catch {
    $('workforce-status').textContent = 'Enter valid JSON or load the example.';
    return;
  }
  $('workforce-submit').disabled = true;
  $('workforce-example').disabled = true;
  $('workforce-input').readOnly = true;
  $('workforce-status').textContent = 'Preparing preview…';
  try {
    if (input && typeof input === 'object' && !Array.isArray(input)) {
      delete input.slackPreviewRef;
      if (selectedSlackRead) input.slackPreviewRef = selectedSlackRead.ref;
    }
    const result = await api('POST', '/api/workforce/preview', input);
    if (version === workforcePreviewVersion) renderWorkforce(result);
  } catch (error) {
    if (version === workforcePreviewVersion) {
      if (error.status === 409 && selectedSlackRead) await recoverSlackRead();
      else $('workforce-status').textContent = error.message;
    }
  } finally {
    $('workforce-submit').disabled = false;
    $('workforce-example').disabled = false;
    $('workforce-input').readOnly = false;
  }
});

/* ---------- pages + refresh ---------- */

let slackConnection = null;
let slackPollTimer;
let slackStatusVersion = 0;

const slackAccountType = {
  member: 'Member', single_channel_guest: 'Single-channel guest', multi_channel_guest: 'Multi-channel guest',
  guest: 'Guest (channel scope unknown)', bot: 'Bot', external: 'External', profile_only: 'Profile only'
};
const slackWorkspaceRole = { member: 'Member', admin: 'Admin', owner: 'Owner', primary_owner: 'Primary owner' };
function slackSnapshotDetails(snapshot, error) {
  const accountsWithEmail = snapshot.accounts.filter((account) => account.email).length;
  const observedAt = new Date(snapshot.observedAt ?? NaN);
  const age = Math.max(0, Date.now() - observedAt.getTime());
  const minutes = Math.floor(age / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: 'always' });
  let lastCompleteRead = 'Unknown';
  if (Number.isFinite(age)) {
    let label = 'Just now';
    if (days) label = relativeTime.format(-days, 'day');
    else if (hours) label = relativeTime.format(-hours, 'hour');
    else if (minutes) label = relativeTime.format(-minutes, 'minute');
    lastCompleteRead = h('time', { datetime: observedAt.toISOString(), title: observedAt.toLocaleString() }, label);
  }
  const facts = [
    ['Workspace', `${snapshot.workspace.name} (${snapshot.workspace.id})`],
    ['Last complete read', lastCompleteRead],
    ['Email coverage', `${accountsWithEmail} of ${snapshot.accounts.length} accounts`]
  ];
  const emailNote = {
    unavailable: 'Ask a Slack app administrator to approve users:read.email for email matching.',
    unknown: 'Slack email permission could not be confirmed.'
  }[snapshot.emailVisibility];
  const notes = [emailNote];
  if (hours >= STALE_HOURS) notes.push(`The last complete snapshot is at least ${STALE_HOURS} hours old. Sync for current data.`);
  if (!Number.isFinite(age)) notes.push('The observation date is unavailable. Sync for current data.');
  if (error) notes.push('Showing the previous complete observation. Complete a fresh sync before using it for a preview.');
  return [
    h('dl', { class: 'connection-facts' }, facts.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value)))),
    ...notes.filter(Boolean).map((note) => h('p', { class: 'hint connection-note' }, note))
  ];
}

const everyText = (ms) => ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`;
const autoSyncText = (state) => `Refreshes automatically every ${everyText(state.autoSyncMs)}.` +
  (state.nextAutoSyncAt ? ` Next read about ${new Date(state.nextAutoSyncAt).toLocaleTimeString()}.` : '');

// Slack keeps deactivated people in its member list, so a removed account stays listed. Say so plainly.
const slackStatusLabels = {
  active: ['allow', 'Active'], deleted: ['block', 'Deactivated'], bot: ['neutral', 'Bot'],
  invited: ['neutral', 'Invited'], external: ['neutral', 'External'], profile_only: ['neutral', 'Profile only']
};
const slackStatusBadge = (status) => {
  const [tone, label] = slackStatusLabels[status] ?? ['neutral', 'Unknown'];
  return h('span', { class: `badge ${tone}` }, label);
};

// Corma's connector states, each with text as well as colour.
const connectorTone = {
  Connected: 'allow', 'Invalid credentials': 'block', 'Needs configuration': 'approval_required', Available: 'neutral', Unavailable: 'neutral'
};
const checkLabels = {
  pass: ['allow', 'Passed'], fail: ['block', 'Fix needed'], warn: ['approval_required', 'Check this'],
  unknown: ['neutral', 'Could not confirm'], waiting: ['neutral', 'Not checked yet']
};

// Retest runs the same read as Sync members. The other buttons take the owner to the setup checks.
async function runCardAction(kind) {
  if (kind === 'retest') {
    await runSlackAction('sync', 'Reading Slack members…');
    document.querySelector('[data-connector="slack"]')?.focus(); // the card was redrawn; keep keyboard users on it
    return;
  }
  $('connect-slack').scrollIntoView({ block: 'start' });
  $('connect-slack-title').focus();
}

function connectorCard(connector) {
  const collected = connector.lastCollected ?
    h('time', { datetime: connector.lastCollected, title: new Date(connector.lastCollected).toLocaleString() }, relativeAge(connector.lastCollected)) :
    'Not collected yet';
  const button = ({ kind, label }, ghost) => h('button', { class: 'button small' + (ghost ? ' ghost' : ''), type: 'button', onclick: () => runCardAction(kind) }, label);
  const readChip = h('span', connector.readWarning ?
    { class: 'chip critical', title: 'The last read failed', 'aria-label': `Read problem: ${connector.readChip}` } : { class: 'chip plain' },
  `${connector.readWarning ? '⚠ ' : ''}${connector.readChip}`);
  return h('article', { class: 'card connector-card' + (connector.failing ? ' failing' : ''), 'data-connector': connector.id, 'data-state': connector.state, tabindex: '-1' },
    h('div', { class: 'connector-top' },
      h('div', {}, h('h2', {}, connector.name), connector.subtitle ? h('small', { class: 'connector-sub' }, connector.subtitle) : null),
      h('span', { class: `badge ${connectorTone[connector.state]}` }, connector.state)),
    h('div', { class: 'connector-chips' }, readChip, h('span', { class: 'chip plain' }, connector.writeChip)),
    h('dl', { class: 'connector-facts' },
      h('div', {}, h('dt', {}, 'What MAIAM can read'), h('dd', {}, connector.reads.map((line) => h('span', {}, line)))),
      h('div', {}, h('dt', {}, 'What MAIAM can change'), h('dd', {}, connector.writes)),
      h('div', {}, h('dt', {}, 'Last data collected'), h('dd', {}, collected))),
    connector.reasons.length ? h('div', { class: 'connector-reason' },
      h('b', {}, connector.reasons.length > 1 ? 'Reasons' : 'Reason'), connector.reasons.map((reason) => h('p', {}, reason))) : null,
    connector.action ? h('div', { class: 'connector-actions' },
      button(connector.action, connector.action.kind === 'review'), connector.secondary ? button(connector.secondary, true) : null) : null);
}

const scopeLabels = {
  pass: ['allow', 'Granted'], fail: ['block', 'Missing'], warn: ['approval_required', 'Check this'],
  unknown: ['neutral', 'Could not confirm'], waiting: ['neutral', 'Not checked yet']
};
const scopePurpose = {
  'scope-members': 'Lists workspace members with their status, account type and role.',
  'scope-email': 'Shows each member’s email so accounts can be matched to people.'
};

const renderConnectorWarning = (state) => { $('nav-connections-warn').hidden = !needsAttention(connectorCatalog(state)); };
let connectorWarningAt = 0;
// The nav dot has to show on every page, so it reads the connection state itself, at most every 15 seconds.
async function updateConnectorWarning() {
  if (Date.now() - connectorWarningAt < 15_000) return;
  connectorWarningAt = Date.now();
  try { renderConnectorWarning(await api('GET', '/api/workforce/slack')); } catch { /* optional hint; the pages show real errors */ }
}

function renderConnectors(state) {
  $('connector-cards').replaceChildren(...connectorCatalog(state).map(connectorCard));
  renderConnectorWarning(state);
  connectorWarningAt = Date.now();
  const checks = slackChecks(state);
  $('slack-checks-basis').textContent = state.snapshot ?
    `These checks describe the read from ${relativeAge(state.snapshot.observedAt)}. After you change the token, restart the server and select Sync members.` :
    'These checks update after the first member read.';
  $('consent-scopes').replaceChildren(...['scope-members', 'scope-email'].map((id) => {
    const scope = checks.find((check) => check.id === id);
    const [tone, label] = scopeLabels[scope.status];
    return h('li', { class: `check ${scope.status}`, 'data-scope': id },
      h('span', { class: `badge ${tone}` }, label), h('strong', {}, scope.title.replace('Permission ', '')), h('small', {}, scopePurpose[id]));
  }));
  $('connect-slack-summary').textContent = checkSummary(checks);
  $('slack-checks').replaceChildren(...checks.map((check) => {
    const [tone, label] = checkLabels[check.status];
    return h('li', { class: `check ${check.status}`, 'data-check': check.id },
      h('span', { class: `badge ${tone}` }, label), h('strong', {}, check.title), h('small', {}, check.detail),
      check.fix && check.status !== 'pass' ? h('p', { class: 'check-fix' }, h('b', {}, 'What to fix: '), check.fix) : null);
  }));
}

function renderSlack(state) {
  if (selectedSlackRead?.ref && selectedSlackRead.ref !== state.previewRef) invalidateWorkforceSlackRead();
  slackConnection = state;
  renderConnectors(state);
  const snapshot = state.snapshot;
  $('slack-demo-controls').hidden = !state.demoRemovalAvailable;
  $('slack-demo-remove').disabled = Boolean(state.syncing);
  $('slack-sync').hidden = Boolean(state.disconnected);
  $('slack-sync').disabled = !state.configured || state.syncing || state.disconnected;
  $('slack-use').hidden = !snapshot;
  $('slack-use').disabled = !state.previewRef;
  $('slack-disconnect').hidden = !snapshot;
  $('slack-disconnect').disabled = state.syncing;
  $('slack-reconnect').hidden = !state.disconnected;
  if (!state.disconnected) $('slack-workspace-id').value = '';
  $('slack-reconnect-button').disabled = !state.configured || state.syncing;
  $('slack-workspace-id').disabled = !state.configured || state.syncing;
  $('slack-status').textContent = state.syncing ? 'Reading Slack members…' : state.error ?
    (slackErrors[state.error] ?? slackErrors.SLACK_SYNC_FAILED) :
    state.disconnected ? 'Slack workspace disconnected.' :
    state.configured ? (snapshot ? 'Complete member read' : 'Ready for the first member read') :
      'Add a Slack test token to the local server to enable sync.';
  $('slack-detail').replaceChildren(...(snapshot ? slackSnapshotDetails(snapshot, state.error) : []));
  if (state.autoSyncMs && !state.disconnected) $('slack-detail').append(h('p', { class: 'hint connection-note', id: 'slack-auto' }, autoSyncText(state)));
  if (state.disconnected && state.retired) {
    $('slack-detail').append(h('p', { class: 'hint' },
      `Previous workspace: ${state.retired.workspace.name} (${state.retired.workspace.id}).`));
    $('slack-detail').append(h('p', { class: 'hint' }, state.configured ?
      'For a different workspace, update the Slack test token on the server first.' :
      'Add a Slack test token to the local server before reconnecting.'));
  }
  $('slack-accounts').replaceChildren(...(snapshot ? [previewTable('Observed Slack accounts',
    ['Name', 'Account ID', 'Email', 'Status', 'Account type', 'Workspace role'],
    snapshot.accounts.map((account) => [
      account.name, account.id, account.email || null, slackStatusBadge(account.status),
      slackAccountType[account.accountType] ?? 'Unknown',
      slackWorkspaceRole[account.workspaceRole] ?? 'Unknown'
    ]))] : []));
}

async function loadSlack(actionError) {
  const version = ++slackStatusVersion;
  clearTimeout(slackPollTimer);
  try {
    const state = await api('GET', '/api/workforce/slack');
    if (version !== slackStatusVersion) return;
    renderSlack(state);
    if (actionError && !state.error && !state.syncing) {
      $('slack-status').textContent = actionError;
      $('slack-use').disabled = true;
    }
    if (state.syncing && currentPage() === 'connections') slackPollTimer = setTimeout(loadSlack, 1500);
  } catch (error) {
    if (version !== slackStatusVersion) return;
    $('slack-status').textContent = error.message;
    $('slack-sync').disabled = !slackConnection?.configured || Boolean(slackConnection.disconnected);
    $('slack-use').disabled = true;
    $('slack-disconnect').disabled = !slackConnection?.snapshot;
    $('slack-reconnect-button').disabled = !slackConnection?.configured;
    $('slack-workspace-id').disabled = !slackConnection?.configured;
  }
}

async function runSlackAction(action, message, body) {
  invalidateWorkforceSlackRead();
  slackStatusVersion += 1;
  clearTimeout(slackPollTimer);
  for (const id of ['slack-sync', 'slack-use', 'slack-disconnect', 'slack-workspace-id', 'slack-reconnect-button']) {
    $(id).disabled = true;
  }
  $('slack-status').textContent = message;
  let actionError;
  try {
    await api('POST', `/api/workforce/slack/${action}`, body);
  } catch (error) {
    actionError = error.message;
  }
  await loadSlack(actionError);
}

$('slack-sync').addEventListener('click', () => runSlackAction('sync', 'Reading Slack members…'));
$('slack-demo-remove').addEventListener('click', async () => {
  try {
    await api('POST', '/api/workforce/slack/demo-removal', {});
    $('slack-demo-status').textContent = 'Morgan was deactivated in the sample data. Sync members to read the change.';
  } catch (error) {
    $('slack-demo-status').textContent = error.message;
  }
});
$('slack-disconnect').addEventListener('click', () => runSlackAction('disconnect', 'Disconnecting Slack workspace…'));
$('slack-reconnect').addEventListener('submit', (event) => {
  event.preventDefault();
  if ($('slack-reconnect-button').disabled) return;
  return runSlackAction('reconnect', 'Reading Slack members…', { workspaceId: $('slack-workspace-id').value });
});

$('slack-use').addEventListener('click', () => {
  if (!slackConnection?.previewRef || $('slack-use').disabled) return;
  const { workspace, observedAt } = slackConnection.snapshot;
  selectWorkforceSlackRead({ ref: slackConnection.previewRef, workspace, observedAt });
  location.hash = '#workforce';
  $('workforce-status').textContent = 'Review the roster, then preview mapping.';
});

/* ---------- workforce overview ---------- */
// Every number here comes from the saved Slack read or a recorded offboarding task.
// Nothing is estimated. Things MAIAM cannot know yet say what source they need.

const relativeAge = (iso) => {
  const minutes = Math.floor(Math.max(0, Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return 'Unknown';
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'always' });
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour');
  return relative.format(-Math.floor(minutes / 1440), 'day');
};

const toneBadge = { ok: 'allow', warn: 'approval_required', bad: 'block', neutral: 'neutral' };

function slackFreshness(slack) {
  const snapshot = slack.snapshot;
  if (slack.disconnected) return { tone: 'neutral', label: 'Disconnected', note: 'The Slack workspace was disconnected.' };
  if (!snapshot) {
    return slack.configured
      ? { tone: 'neutral', label: 'No read yet', note: 'Run the first member read in Connections.' }
      : { tone: 'neutral', label: 'Not connected', note: 'Add a Slack test token to the local server.' };
  }
  if (slack.error) return { tone: 'bad', label: 'Needs attention', note: 'The last sync failed. Showing the previous complete read.' };
  const hours = (Date.now() - Date.parse(snapshot.observedAt)) / 3_600_000;
  if (!(hours < STALE_HOURS)) return { tone: 'warn', label: 'Stale', note: `The last complete read is ${STALE_HOURS} hours old or older.` };
  return { tone: 'ok', label: 'Connected', note: 'The last complete read is fresh.' };
}

// null means "not read yet", which is shown as a dash. A real 0 from a complete read stays 0.
const count = (value, tone) => value === null ?
  h('span', { class: 'count zero', title: 'Not read yet' }, '—') :
  h('span', { class: `count ${value ? tone : 'zero'}` }, String(value));
const workRow = (href, title, note, right) => h(href ? 'a' : 'div', { class: href ? 'work-row' : 'work-row static', ...(href ? { href } : {}) },
  h('strong', {}, title), h('small', {}, note), right);
const workCard = (title, hint, ...rows) => h('section', { class: 'card work-card' },
  h('div', { class: 'card-head' }, h('h2', {}, title), h('span', { class: 'hint' }, hint)), ...rows);
const overviewMetric = (label, value, note, badge) => h('div', { class: 'metric' },
  h('div', { class: 'metric-top' }, label, badge ?? null), h('strong', {}, value), h('small', {}, note));

function accountMixLabel(account) {
  if (account.status === 'deleted') return 'Deactivated';
  if (account.status === 'invited') return 'Invited';
  return slackAccountType[account.accountType] ?? 'Unclassified';
}

let overviewKey = '';
let overviewRequest = 0;

function renderOverview({ slack, tasks }) {
  const pending = latest ? latest.decisions.filter(isPending).length : null;
  const minute = Math.floor(Date.now() / 60_000);
  const key = JSON.stringify([slack, tasks.map((task) => task.status), pending, minute]);
  if (key === overviewKey) return;
  overviewKey = key;

  const snapshot = slack.snapshot;
  const accounts = snapshot?.accounts ?? [];
  const live = accounts.filter((account) => account.status !== 'deleted');
  const fresh = slackFreshness(slack);
  const freshBadge = h('span', { class: `badge ${toneBadge[fresh.tone]}` }, fresh.label);
  const show = (value) => (snapshot ? String(value) : '—');
  const privileged = live.filter((account) => ['owner', 'primary_owner', 'admin'].includes(account.workspaceRole)).length;
  const guests = live.filter((account) => ['single_channel_guest', 'multi_channel_guest', 'guest', 'external', 'profile_only'].includes(account.accountType)).length;
  const board = boardCounts(tasks);

  $('ov-metrics').replaceChildren(
    overviewMetric('Slack accounts', show(accounts.length), snapshot ? snapshot.workspace.name : fresh.note),
    overviewMetric('Active', show(accounts.filter((account) => account.status === 'active').length), 'Slack reports these accounts active'),
    overviewMetric('Deactivated', show(accounts.filter((account) => account.status === 'deleted').length), 'Deleted or suspended in Slack'),
    overviewMetric('Last data collected', snapshot ? relativeAge(snapshot.observedAt) : '—', snapshot ? 'Source: Slack members read' : fresh.note, freshBadge));

  $('ov-work').replaceChildren(
    workCard('Access', 'From the last Slack read',
      workRow('#connections', 'Privileged accounts', 'Owners and admins', count(snapshot ? privileged : null, 'warn')),
      workRow('#connections', 'Guests and external', 'Guest, external or profile-only accounts', count(snapshot ? guests : null, 'warn'))),
    workCard('Offboarding', 'Verified only after a fresh Slack read',
      workRow('#workforce', 'Upcoming', 'Opened, waiting for removal', count(board.upcoming, 'warn')),
      workRow('#workforce', 'Ongoing', 'Removal recorded, waiting on a fresh read', count(board.ongoing, 'warn')),
      workRow('#workforce', 'Needs attention', 'Still active, failed, or Slack unreadable', count(board.needs_attention, 'bad')),
      workRow('#workforce', 'Verified', 'Fresh Slack read shows the account deactivated', count(board.verified, 'ok'))),
    workCard('Data and approvals', 'What needs a source or a decision',
      workRow(null, 'Upcoming joiners and leavers', 'Next 7 days. Needs an HR source.', h('span', { class: 'badge neutral' }, 'Needs HR source')),
      workRow('#connections', 'Slack read', fresh.note, freshBadge.cloneNode(true)),
      workRow('#approvals', 'Agent approvals waiting', 'High-risk agent actions that need you', count(pending, 'warn'))));

  $('ov-sources').replaceChildren(
    h('div', { class: 'source-row' }, h('strong', {}, 'Slack'),
      h('small', {}, snapshot ? `${snapshot.workspace.name} · last data collected ${relativeAge(snapshot.observedAt)}` +
        (slack.autoSyncMs && !slack.disconnected ? ` · refreshes every ${everyText(slack.autoSyncMs)}` : '') : fresh.note),
      freshBadge.cloneNode(true)),
    ...[['HR source', 'Roster is pasted into Identity preview. A live HR connection is planned.'],
      ['Identity provider', 'Google Workspace or Microsoft Entra ID. Planned.']].map(([name, note]) =>
      h('div', { class: 'source-row' }, h('strong', {}, name), h('small', {}, note), h('span', { class: 'badge neutral' }, 'Planned'))));

  const mix = new Map();
  accounts.forEach((account) => mix.set(accountMixLabel(account), (mix.get(accountMixLabel(account)) ?? 0) + 1));
  $('ov-mix').replaceChildren(...(snapshot
    ? [...mix].sort((a, b) => b[1] - a[1]).map(([label, value]) => h('div', { class: 'mix-row' },
      h('span', {}, label), h('div', { class: 'bar' }, h('span', { style: `width:${Math.round((value / accounts.length) * 100)}%` })), h('b', {}, String(value))))
    : [h('p', { class: 'hint' }, 'Read Slack members in Connections to see the account mix.')]));
}

let overviewAgentsKey = '';
function renderOverviewAgents(state) {
  const active = state.agents.filter((agent) => agent.status === 'active').length;
  const pending = state.decisions.filter(isPending).length;
  const blocked = state.decisions.filter((decision) => decision.decision === 'block').length;
  const key = JSON.stringify([active, state.agents.length, pending, blocked, state.ledger.verified]);
  if (key === overviewAgentsKey) return;
  overviewAgentsKey = key;
  $('ov-agents').replaceChildren(
    h('span', {}, h('b', {}, `${active} of ${state.agents.length}`), ' agents active · ', h('b', {}, String(pending)), ' waiting for you · ',
      h('b', {}, String(blocked)), ' actions blocked'),
    h('span', { class: `badge ${state.ledger.verified ? 'allow' : 'block'}` }, state.ledger.verified ? 'Audit chain verified' : 'Audit chain broken'));
}

async function loadOverview() {
  const request = ++overviewRequest;
  try {
    const [slack, { tasks }] = await Promise.all([api('GET', '/api/workforce/slack'), api('GET', '/api/workforce/tasks')]);
    if (request !== overviewRequest) return;
    $('ov-status').textContent = '';
    renderOverview({ slack, tasks });
  } catch (error) {
    if (request === overviewRequest && !locked) $('ov-status').textContent = `Overview could not load: ${error.message}`;
  }
}

setInterval(() => { if (currentPage() === 'overview' && !locked) loadOverview(); }, 5000);
// When the server refreshes Slack on a timer, keep the Connections page in step without a click.
setInterval(() => {
  if (currentPage() === 'connections' && !locked && slackConnection?.autoSyncMs && !slackConnection.syncing) loadSlack();
}, 5000);

const pages = ['overview', 'connections', 'workforce', 'agents', 'access', 'approvals', 'spend', 'ledger', 'plans'];
const titles = {
  overview: 'Overview', connections: 'Connections', workforce: 'Identity preview', agents: 'Agent overview', access: 'Access map',
  approvals: 'Approvals', ledger: 'Audit log', plans: 'Plans', spend: 'Spend'
};
let locked = false;

function currentPage() {
  const page = location.hash.slice(1);
  return pages.includes(page) ? page : 'overview';
}

function showPage() {
  const page = currentPage();
  $('locked').hidden = !locked;
  document.querySelectorAll('[data-page]').forEach((node) => { node.hidden = locked || node.dataset.page !== page; });
  document.querySelectorAll('[data-nav]').forEach((node) => node.classList.toggle('active', node.dataset.nav === page));
  $('crumb').textContent = titles[page];
  if (page === 'overview' && !locked) { overviewKey = ''; loadOverview(); }
  if (page === 'connections' && !locked) loadSlack();
  if (page === 'workforce' && !locked) loadWorkforceTasks();
  window.scrollTo(0, 0);
}

async function refresh() {
  try {
    latest = await api('GET', '/api/state');
    if (locked) { locked = false; showPage(); }
    renderChrome(latest);
    renderStats(latest);
    renderJourney(latest);
    renderRequests('ov-gate', latest);
    renderRequests('gate', latest);
    renderActivity(latest);
    renderFeed(latest);
    renderAccess(latest);
    renderSpend(latest);
    renderLedger(latest);
    renderPlans(latest);
    renderOverviewAgents(latest);
    updateConnectorWarning();
  } catch (error) {
    if (error.message.includes('Owner session')) {
      if (!locked) { locked = true; showPage(); }
    } else {
      toast(`Control plane unreachable: ${error.message}`);
    }
  }
}

$('ledger-filter').addEventListener('change', () => latest && renderLedger(latest));
window.addEventListener('hashchange', () => { showPage(); });

if (new URLSearchParams(location.search).get('billing') === 'return') {
  history.replaceState(null, '', '/');
  api('POST', '/api/billing/sync')
    .then(({ plan }) => toast(plan === 'pro' ? 'Payment verified with Mollie. Pro is active.' : 'Payment not confirmed by Mollie yet.'))
    .catch((error) => toast(error.message))
    .finally(refresh);
}

showPage();
refresh();
setInterval(refresh, 1000);
