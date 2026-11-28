# MAIAM Product Requirements

## Product statement

MAIAM is the control layer that sits between an AI agent and a consequential tool action. Its job is to identify the agent, decide whether the action may proceed, require approval where needed, retain evidence, and expose the cost of model use.

## Target user and job

The primary user is an engineering, security, or IT lead who needs to let a small number of AI agents act on business systems without losing accountability or budget control.

They need to answer: **which agent did what, for whom, under which policy, with whose approval, and at what cost?**

## MVP capabilities

### 1. Agent identity

- Create an `agent_id` unique to the workspace.
- Require a display name, owner, status, provider/model metadata, and allowed tool declarations.
- Carry an invocation/correlation ID and optional initiating principal on every action.
- Disable an agent server-side without deleting its history.

### 2. Policy decision point and enforcement point

- A backend endpoint receives the agent identity, tool, proposed arguments, risk classification, and relevant context.
- Rules resolve deterministically to `allow`, `block`, or `approval_required` with a machine-readable reason and policy version.
- Tool execution is permitted only with a valid, unexpired backend decision. The browser/UI cannot bypass it.
- Approval requests bind to the action digest so that changed arguments require a new decision.

### 3. Audit ledger

- Append event records for agent registration, policy evaluation, approval, execution attempt/result, usage capture, budget warning/block, and payment update.
- Include timestamp, actor, agent, correlation ID, policy/version, event type, payload digest, and previous-event hash where supported.
- Present a human-readable activity timeline and exportable structured records.
- Do not call the ledger immutable or tamper-proof until the storage/verification design warrants it.

### 4. OpenAI usage and budgets

- Use the OpenAI Responses API for new integrations and retain response usage supplied by the provider.
- Store raw token/tool usage separately from MAIAM's calculated estimate.
- Price against a versioned rate card; account for model and tool charges where applicable.
- Enforce workspace and agent budgets before dispatch using conservative reservations, then reconcile from returned usage.
- Never expose or log the OpenAI API key.

### 5. Mollie test checkout

- Create payments only with a test API key or equivalent test-mode credential.
- Redirect to the provider-supplied checkout URL; validate webhook events server-side before changing entitlement state.
- Treat browser return URLs as advisory, not proof of payment.
- Keep payment IDs, checkout state, and entitlements in the audit ledger.

## Key flows

### Policy-protected action

1. Client submits proposed action; no tool runs yet.
2. Backend identifies the agent and evaluates policy.
3. Blocked actions stop and create an audit event.
4. Approval-required actions become immutable approval requests.
5. An authorized reviewer approves or rejects.
6. Backend executes the action only after a valid allow/approval decision and logs the result.

### Usage and budget

1. MAIAM reserves the worst-case configured amount before OpenAI dispatch.
2. The provider response supplies token/tool usage.
3. MAIAM records provider-reported usage and a rate-card estimate.
4. Reservation is reconciled; a warning or block applies before the next action if a limit is reached.

## Success criteria

- A blocked action cannot execute through the demonstrated backend integration.
- An approval action cannot execute before approval or after action data changes.
- Every demo action has a filterable identity-to-outcome audit trail.
- Usage shown in MAIAM is traceable to provider response fields and a dated rate card.
- A Mollie test payment changes entitlement only after a verified provider status.

## Design direction

MAIAM should feel like a vigilant, approachable control room. The black cat mascot appears as a compact sentinel in navigation, decision states, and empty states; it should be custom illustration/mark work, not generated animal imagery. Use high-contrast editorial type, structured tables, and clear decision badges. Do not use generic AI-gradient surfaces.

## Explicitly out of scope for MVP

- Live payment collection, tax/invoicing, and refunds.
- Compliance certification or a claim of universal agent coverage.
- Automatic policy generation without human review.
- Credential vault replacement, cross-cloud SIEM replacement, or fully autonomous remediation.
