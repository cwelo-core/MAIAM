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

function formatEvent(event) {
  const label = event.type.replaceAll('_', ' ');
  const time = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(new Date(event.occurredAt));
  return `<li><span class="event-icon ${event.type === 'approval_recorded' ? 'approved' : 'evaluated'}">${event.type === 'approval_recorded' ? '✓' : '⌁'}</span><div><strong>${label}</strong><p>${event.details.agentId ?? 'Owner'} · ${time}</p></div></li>`;
}

async function refreshEvents() {
  const response = await fetch('/api/audit');
  const { events } = await response.json();
  eventList.innerHTML = events.length
    ? events.map(formatEvent).join('')
    : '<li><span class="event-icon neutral">⌁</span><div><strong>No events yet</strong><p>Review the policy to begin the trail.</p></div></li>';
}

evaluateButton.addEventListener('click', async () => {
  evaluateButton.disabled = true;
  evaluateButton.textContent = 'Evaluating…';
  const response = await fetch('/api/policy/evaluate', {
    body: JSON.stringify({ action: proposedAction }),
    headers: { 'content-type': 'application/json' },
    method: 'POST'
  });
  const { decision } = await response.json();
  pendingDecisionId = decision.decisionId;
  reason.textContent = decision.reason;
  decisionLabel.textContent = 'Approval required';
  decisionLabel.className = 'pill amber';
  approveButton.disabled = false;
  evaluateButton.textContent = 'Policy evaluated';
  await refreshEvents();
});

approveButton.addEventListener('click', async () => {
  approveButton.disabled = true;
  approveButton.textContent = 'Recording…';
  const response = await fetch('/api/policy/approve', {
    body: JSON.stringify({ approverId: 'workspace_owner', decisionId: pendingDecisionId }),
    headers: { 'content-type': 'application/json' },
    method: 'POST'
  });
  const { decision, executable } = await response.json();
  if (!executable) {
    reason.textContent = 'The approval could not be verified.';
    return;
  }

  decisionLabel.textContent = 'Approved';
  decisionLabel.className = 'pill green';
  reason.textContent = `Approved by ${decision.approverId}. The execution gate is now open for this exact action.`;
  approveButton.textContent = 'Action approved';
  await refreshEvents();
});

document.querySelector('#refresh-events').addEventListener('click', refreshEvents);
