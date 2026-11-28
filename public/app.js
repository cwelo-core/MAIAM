const proposedAction = {
  agentId: 'agent_support',
  args: { recipient: 'customer@example.com', subject: 'Your MAIAM workspace is ready' },
  risk: 'high',
  tool: 'send_email'
};

const evaluateButton = document.querySelector('#evaluate-button');
const approveButton = document.querySelector('#approve-button');
const decisionLabel = document.querySelector('#decision-label');
const eventList = document.querySelector('#event-list');
const reason = document.querySelector('#reason');
let pendingDecisionId;

function formatEventType(type) {
  return type.replaceAll('_', ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}

function eventElement(event) {
  const item = document.createElement('li');
  const dot = document.createElement('span');
  const content = document.createElement('div');
  const title = document.createElement('strong');
  const metadata = document.createElement('p');
  const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(event.occurredAt));

  dot.className = 'event-dot';
  title.textContent = formatEventType(event.type);
  metadata.textContent = `${event.details.agentId ?? event.details.approverId ?? 'Control plane'} · ${time}`;
  content.append(title, metadata);
  item.append(dot, content);
  return item;
}

function emptyEventElement() {
  const item = document.createElement('li');
  const dot = document.createElement('span');
  const content = document.createElement('div');
  const title = document.createElement('strong');
  const message = document.createElement('p');

  dot.className = 'event-dot';
  title.textContent = 'No decisions recorded';
  message.textContent = 'Evaluate the action to start an evidence chain.';
  content.append(title, message);
  item.append(dot, content);
  return item;
}

async function refreshEvents() {
  const response = await fetch('/api/audit');
  const { events } = await response.json();
  eventList.replaceChildren(...(events.length ? events.map(eventElement) : [emptyEventElement()]));
}

async function readResponse(response) {
  const body = await response.json();

  if (!response.ok) {
    throw new Error(body.error ?? 'The control plane could not process this request.');
  }

  return body;
}

evaluateButton.addEventListener('click', async () => {
  evaluateButton.disabled = true;
  evaluateButton.textContent = 'Evaluating…';

  try {
    const response = await fetch('/api/policy/evaluate', {
      body: JSON.stringify({ action: proposedAction }),
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    });
    const { decision } = await readResponse(response);
    pendingDecisionId = decision.decisionId;
    reason.textContent = decision.reason;
    decisionLabel.textContent = 'Approval required';
    decisionLabel.className = 'badge approval';
    approveButton.disabled = false;
    evaluateButton.textContent = 'Policy evaluated';
    await refreshEvents();
  } catch (error) {
    reason.textContent = error.message;
    evaluateButton.disabled = false;
    evaluateButton.textContent = 'Retry evaluation';
  }
});

approveButton.addEventListener('click', async () => {
  approveButton.disabled = true;
  approveButton.textContent = 'Recording…';

  try {
    const response = await fetch('/api/policy/approve', {
      body: JSON.stringify({ approverId: 'workspace_owner', decisionId: pendingDecisionId }),
      headers: { 'content-type': 'application/json' },
      method: 'POST'
    });
    const { decision, executable } = await readResponse(response);

    if (!executable) {
      throw new Error('The approval could not be verified.');
    }

    decisionLabel.textContent = 'Approved';
    decisionLabel.className = 'badge approved';
    reason.textContent = `Approved by ${decision.approverId}. The execution gate is open only for this exact action.`;
    approveButton.textContent = 'Action approved';
    await refreshEvents();
  } catch (error) {
    reason.textContent = error.message;
    approveButton.disabled = false;
    approveButton.textContent = 'Retry approval';
  }
});

document.querySelector('#refresh-events').addEventListener('click', refreshEvents);
