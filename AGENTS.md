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
- Current palette (approved by the founders): graphite #0b0b0e canvas with charcoal surfaces, soft ivory #f4f1f5 text, one violet accent #9b76ff, with teal = allowed, amber = needs approval, red = blocked. Do not use gradients.
- Use the supplied polished black-cat sentinel asset sparingly as a premium brand companion. Do not substitute emoji, clip-art, or a simplified cartoon cat.
- Today authority is expressed as tool risk (low / high / critical). L0–L4 access levels are a roadmap item; never imply that a visual badge grants authority.
- Prefer explainable copy such as “blocked until owner approval” over vague AI language.

## Brand

- Preserve MAIAM's black cat mascot and restrained high-contrast visual language.
- Avoid generic AI-gradient imagery and copied competitor visual assets or text.

## Handoff for coding agents (Codex / ChatGPT)

Read README.md (what's real vs simulated) and PLAN.md (status + next phases) first.

Map:
- `src/server.js`: HTTP routes, auth (agent Bearer keys, owner session via `/login?token=` printed at startup), decision store, execute gate, budget + Mollie wiring.
- `src/policy-engine.js`: deterministic decisions, action digest binding, state machine (pending → approved | rejected → consumed).
- `src/tools.js`: server-owned tool catalogue and risk. Add new tools here; adapters are simulated.
- `src/llm.js`: OpenAI Responses API adapter (simulator without key). A second-provider adapter belongs here with the same `generate()` shape.
- `src/usage-budget.js`, `src/audit-ledger.js`, `src/agent-registry.js`, `src/persistence.js`, `src/mollie.js`, `src/canonical.js`: single-purpose modules. `persistence.js` stores only key hashes, never plaintext agent credentials.
- `public/`: dashboard (no framework, strict CSP, polls `/api/state`). `scripts/agent.js`: demo agent.

Rules for changes:
- `npm test` must stay green. Add a test in `test/server.test.js` for any new security behaviour.
- Never move a decision into the browser. Never take identity, risk, or approver from a request body.
- No new dependencies without a reason a few lines of Node can't cover.

Current priorities: credential custody for real business connectors → owner policy editing → SSO and workspace tenancy → resilient production deployment. The OpenAI and second-provider adapters, Node 22 CI, and MCP gateway are already implemented; retain their existing server-side budget, audit, and fail-closed behaviour.

## Parallel work lanes (avoid collisions)

- **UI lane** (`public/*` only): dashboard pages, access map, styling. Never edits `src/` or `test/`.
- **Backend lane** (`src/*`, `test/*`, `scripts/*`): routes, persistence, providers, tests. Never edits `public/`.
- The contract between lanes is `GET /api/state` plus the routes in `src/server.js`. If you change a response shape, update `public/app.js` in the same PR or say so in the PR body.
- One branch and one PR per task. Branch from the latest `feat/mvp`; run `git pull --rebase` before pushing. Do not force-push shared branches.
- `npm test` must pass before every push.
