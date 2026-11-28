# MAIAM Engineering Guide

## Safety and collaboration

- Preserve existing work. Inspect status, branch, and relevant history before edits; never reset, force-push, or overwrite an existing file without reviewing it.
- Use a feature branch unless the repository's documented workflow says otherwise.
- Keep commits focused and explain the user-visible effect.
- Do not deploy, publish, use live payment credentials, or make paid API calls unless the user explicitly authorizes it.
- Never print, commit, or place secrets in fixtures. Add environment-variable names to documentation rather than values.
- Start every task by checking the current branch, working tree, and relevant recent commits. Do not overwrite parallel work.
- Keep one focused concern per branch and pull request. Describe the affected product capability, risks, and validation in the PR body.

## Product boundary

- MAIAM is a runtime control plane for AI agents: identity, authority, policy enforcement, approvals, evidence, and budgets.
- IAM for AI is the core. AI-assisted policy explanation, anomaly review, and suggestions must remain advisory until a human-approved policy is enforced by the backend.
- Do not position MAIAM as a replacement for an identity provider, a general SaaS-management suite, or a compliance certification.

## Control-plane rules

- Treat the backend as the only policy enforcement point. Frontend state is presentation, never authorization.
- Bind approvals to a canonical action digest, expiration, policy version, agent identity, and correlation ID.
- Append audit events; issue compensating/correction events instead of editing historical events.
- Keep provider-reported usage distinct from MAIAM-calculated cost estimates and their rate-card version.
- Default to deny when identity, policy data, approval validity, or budget reservation cannot be verified.
- Require every executable action to carry an agent ID, owner/delegation context, correlation ID, policy version, action digest, and expiry.
- Preserve provider-reported usage alongside MAIAM estimates; never report an estimate as an invoice or provider fact.
- Treat in-memory state as demo-only. Add durable storage and access controls before claiming persistence or multi-user readiness.

## Payments

- Test mode only. Use `MOLLIE_TEST_API_KEY` and a verified webhook endpoint in a non-production environment.
- Validate webhook authenticity and fetch/verify provider payment status before granting entitlement.
- Never treat a redirect/return URL as payment confirmation.

## Validation

- Add focused automated tests for policy evaluation, approval binding/expiry, budget enforcement, audit append behavior, and payment-status verification.
- Run the narrowest relevant test command first, then the repository's standard checks when practical.
- Document any tests not run and why.
- For user-visible workflow changes, validate the full path: identity → policy → approval or block → ledger → resulting budget state.

## Design system

- Build an interactive control surface, not a generic metric dashboard. The primary view must help a user understand owner, agent, authority, current decision, evidence, and spend.
- Use solid ink/charcoal surfaces with deliberate purple, cyan, green, and amber state accents. Do not use gradients.
- Use the supplied polished black-cat sentinel asset sparingly as a premium brand companion. Do not substitute emoji, clip-art, or a simplified cartoon cat.
- Make access levels explicit: L0 no execution, L1 read-only, L2 bounded execution, L3 owner approval, L4 emergency/privileged. Never imply that a visual badge grants authority.
- Prefer explainable copy such as “blocked until owner approval” over vague AI language.

## Brand

- Preserve MAIAM's black cat mascot and restrained high-contrast visual language.
- Avoid generic AI-gradient imagery and copied competitor visual assets or text.
