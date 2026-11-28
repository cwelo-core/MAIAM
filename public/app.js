// Presentation only. Every decision shown here was made and enforced by the server.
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
  if (!response.ok) throw new Error(payload.error ?? `Request failed (${response.status})`);
  return payload;
}

let latest = null;

function enterMaiam() {
  const welcome = $('welcome');
  welcome.classList.add('leaving');
  window.setTimeout(() => { welcome.hidden = true; }, 260);
  if (!location.hash) location.hash = '#access';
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
  if (pending > lastPending && currentPage() !== 'approvals' && currentPage() !== 'overview') toast('A high-risk action is waiting for you in Approvals.');
  lastPending = pending;
}
let lastPending = 0;

/* ---------- overview ---------- */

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

/* ---------- requests (overview + approvals) ---------- */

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

/* ---------- agent registration ---------- */

function safeAgentId(name) {
  const stem = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 42) || 'new_agent';
  return `agent_${stem}_${Math.random().toString(36).slice(2, 7)}`;
}

function closeAgentDialog() {
  $('agent-dialog').close();
}

function openAgentDialog() {
  if (!latest) return;
  const form = $('agent-form');
  form.reset();
  $('agent-budget').value = '0.02';
  $('agent-tools').replaceChildren(...latest.tools.map((tool) => {
    const id = `tool-choice-${tool.tool.replaceAll('.', '-')}`;
    const input = h('input', { id, name: 'agent-tools', type: 'checkbox', value: tool.tool });
    return h('label', { class: `tool-choice ${tool.risk}` }, input, h('span', {}, h('strong', {}, tool.tool), h('small', {}, tool.label)), h('em', {}, tool.risk));
  }));
  $('agent-key-reveal').hidden = true;
  form.hidden = false;
  $('agent-dialog').showModal();
  $('agent-name').focus();
}

async function createAgent(event) {
  event.preventDefault();
  const button = event.submitter;
  const displayName = $('agent-name').value.trim();
  const tools = [...document.querySelectorAll('[name="agent-tools"]:checked')].map((input) => input.value);
  if (!tools.length) return toast('Choose at least one tool for this agent.');

  const body = {
    agentId: $('agent-id').value.trim() || safeAgentId(displayName),
    budgetUsd: Number($('agent-budget').value),
    displayName,
    framework: $('agent-framework').value,
    tools
  };
  button.disabled = true;
  try {
    const { agent, apiKey } = await api('POST', '/api/agents', body);
    $('created-agent-key').value = apiKey;
    $('created-agent-summary').textContent = `${agent.displayName} can now ask MAIAM about ${agent.allowedTools.length} selected tool${agent.allowedTools.length === 1 ? '' : 's'}.`;
    $('agent-form').hidden = true;
    $('agent-key-reveal').hidden = false;
    await refresh();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

async function copyAgentKey() {
  const key = $('created-agent-key').value;
  try {
    await navigator.clipboard.writeText(key);
    toast('Agent key copied. Store it in the agent app, not in source code.');
  } catch {
    $('created-agent-key').focus();
    $('created-agent-key').select();
    toast('Key selected. Copy it, then keep it out of source code.');
  }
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

/* ---------- policies ---------- */

const readableDecision = {
  allow: 'Allow automatically',
  approval_required: 'Require approval',
  block: 'Block'
};

function scopeText(values, noun) {
  if (!values?.length || values.includes('*')) return `Any ${noun}`;
  return values.join(', ');
}

function conditionText(condition) {
  const { field, operator, value } = condition;
  const shown = Array.isArray(value) ? value.map((item) => JSON.stringify(item)).join(', ') : JSON.stringify(value);
  const operatorText = { equals: '=', in: 'is one of', '>': '>', '>=': '>=', '<': '<', '<=': '<=' }[operator] ?? operator;
  return operator === 'in' ? `${field} ${operatorText} [${shown}]` : `${field} ${operatorText} ${shown}`;
}

function renderPolicy(state) {
  const { rules = [], version } = state.policy ?? {};
  $('policy-version').textContent = version ?? state.policyVersion ?? 'Current policy';
  $('policy-count').textContent = `${rules.length} ordered rule${rules.length === 1 ? '' : 's'} · default block`;

  if (!rules.length) {
    $('policy-rules').replaceChildren(h('li', { class: 'empty-policy' }, h('strong', {}, 'No rules are active.'), 'MAIAM will block every action until an owner publishes a rule.'));
  } else {
    $('policy-rules').replaceChildren(...rules.map((rule, index) => {
      const conditions = rule.arguments?.length ? rule.arguments.map(conditionText).join(' AND ') : 'Any arguments';
      return h('li', { class: `policy-rule ${rule.decision}` },
        h('span', { class: 'policy-order mono' }, String(index + 1).padStart(2, '0')),
        h('div', { class: 'policy-main' },
          h('div', { class: 'policy-title' }, h('strong', {}, readableDecision[rule.decision] ?? rule.decision), h('code', {}, rule.id)),
          h('p', { class: 'policy-match' }, h('span', {}, scopeText(rule.agentIds, 'agent')), h('i', {}, 'can use'), h('code', {}, scopeText(rule.tools, 'tool')), h('i', {}, 'when'), h('span', { class: 'mono' }, conditions)),
          h('p', { class: 'policy-reason' }, rule.reason)),
        h('span', { class: `badge ${rule.decision}` }, decisionLabel[rule.decision]));
    }));
  }

  const frameworkCounts = new Map();
  state.agents.forEach((agent) => {
    const framework = agent.framework ?? 'custom';
    frameworkCounts.set(framework, (frameworkCounts.get(framework) ?? 0) + 1);
  });
  const rows = [...frameworkCounts.entries()];
  $('policy-frameworks').replaceChildren(...(rows.length ? rows.map(([framework, count]) => h('div', { class: 'framework-row' },
    h('div', {}, h('strong', {}, framework), h('span', {}, `${count} registered agent${count === 1 ? '' : 's'}`)),
    h('span', { class: 'badge allow' }, 'Governed'))) : [h('div', { class: 'empty-policy' }, h('strong', {}, 'No agents registered yet.'), 'Register an agent to attach its framework to the shared enforcement trail.')]));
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

/* ---------- pages + refresh ---------- */

const pages = ['overview', 'access', 'policy', 'approvals', 'spend', 'ledger', 'plans'];
const titles = { access: 'Access map', approvals: 'Approvals', ledger: 'Audit log', overview: 'Overview', plans: 'Plans', policy: 'Policies', spend: 'Spend' };
let locked = false;

function currentPage() {
  const page = location.hash.slice(1);
  return pages.includes(page) ? page : 'access';
}

function showPage() {
  const page = currentPage();
  $('locked').hidden = !locked;
  document.querySelectorAll('[data-page]').forEach((node) => { node.hidden = locked || node.dataset.page !== page; });
  document.querySelectorAll('[data-nav]').forEach((node) => node.classList.toggle('active', node.dataset.nav === page));
  $('crumb').textContent = titles[page];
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
    renderPolicy(latest);
    renderSpend(latest);
    renderLedger(latest);
    renderPlans(latest);
  } catch (error) {
    if (error.message.includes('Owner session')) {
      if (!locked) { locked = true; showPage(); }
    } else {
      toast(`Control plane unreachable: ${error.message}`);
    }
  }
}

$('ledger-filter').addEventListener('change', () => latest && renderLedger(latest));
$('add-agent').addEventListener('click', openAgentDialog);
$('agent-form').addEventListener('submit', createAgent);
$('cancel-agent').addEventListener('click', closeAgentDialog);
$('close-agent-dialog').addEventListener('click', closeAgentDialog);
$('copy-agent-key').addEventListener('click', copyAgentKey);
$('done-agent').addEventListener('click', closeAgentDialog);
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
