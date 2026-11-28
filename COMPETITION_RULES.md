# MAIAM Competition Rules

## Purpose

These rules keep the MAIAM launch focused on a credible, safe product demonstration rather than a broad security-platform claim.

## Required demo path

1. Register an agent with a unique identity and accountable human owner.
2. Submit a proposed tool action to the backend policy endpoint.
3. Show a deterministic `allow`, `block`, or `approval_required` decision before execution.
4. For an approval decision, record a human decision and execute only after approval.
5. Record a chained audit event for every material transition.
6. Capture OpenAI response usage and calculate budget consumption from configured model rates.
7. Complete a Mollie **test-mode** checkout and record the verified payment status through a webhook-safe flow.

## Non-negotiables

- Policy enforcement happens on the server; UI checks are never treated as controls.
- Every action has agent identity, owner/delegation context, policy version, and correlation ID.
- Secrets stay in environment configuration. Never commit API keys, webhook secrets, tokens, or private customer data.
- Mollie remains in test mode. Do not create a live payment or deploy this repository as part of this work.
- Usage/budget figures are labelled as provider-reported or MAIAM-estimated, never silently mixed.
- The audit ledger is append-only at the application boundary; corrections are new events, not edits.

## Brand guardrails

- Use the MAIAM black cat mascot as the product's recognizable safety signal.
- Prefer ink black, paper/off-white, and one controlled accent colour. Avoid generic neon/mesh AI gradients, robot stock art, and surveillance cliches.
- The cat represents watchful permissioning, not a claim of autonomous omniscience.

## Scope boundaries

The launch pack is a product prototype and decision record. It does not certify compliance, replace an IAM system, or promise tamper-proof storage until cryptographic and operational guarantees are implemented and independently reviewed.
