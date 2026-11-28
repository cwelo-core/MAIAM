# MAIAM Engineering Guide

## Safety and collaboration

- Preserve existing work. Inspect status, branch, and relevant history before edits; never reset, force-push, or overwrite an existing file without reviewing it.
- Use a feature branch unless the repository's documented workflow says otherwise.
- Keep commits focused and explain the user-visible effect.
- Do not deploy, publish, use live payment credentials, or make paid API calls unless the user explicitly authorizes it.
- Never print, commit, or place secrets in fixtures. Add environment-variable names to documentation rather than values.

## Control-plane rules

- Treat the backend as the only policy enforcement point. Frontend state is presentation, never authorization.
- Bind approvals to a canonical action digest, expiration, policy version, agent identity, and correlation ID.
- Append audit events; issue compensating/correction events instead of editing historical events.
- Keep provider-reported usage distinct from MAIAM-calculated cost estimates and their rate-card version.
- Default to deny when identity, policy data, approval validity, or budget reservation cannot be verified.

## Payments

- Test mode only. Use `MOLLIE_TEST_API_KEY` and a verified webhook endpoint in a non-production environment.
- Validate webhook authenticity and fetch/verify provider payment status before granting entitlement.
- Never treat a redirect/return URL as payment confirmation.

## Validation

- Add focused automated tests for policy evaluation, approval binding/expiry, budget enforcement, audit append behavior, and payment-status verification.
- Run the narrowest relevant test command first, then the repository's standard checks when practical.
- Document any tests not run and why.

## Brand

- Preserve MAIAM's black cat mascot and restrained high-contrast visual language.
- Avoid generic AI-gradient imagery and copied competitor visual assets or text.
