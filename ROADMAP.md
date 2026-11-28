# MAIAM Roadmap

## North star

MAIAM is the control plane that lets a team answer: **which agent acted, for whom, under what authority, with whose approval, and at what cost?**

## Milestone 1 — Control-map demo

**Status: complete. Superseded by `feat/mvp`, which adds the items checked below.**

- [x] Agent identity with owner, lifecycle, and declared tool scope.
- [x] Backend default-deny policy decision and exact-action approval binding.
- [x] Hash-linked evidence events.
- [x] Budget reservation/reconciliation domain model.
- [x] Interactive owner → agent → tool → policy → evidence → cost map.

**Definition of done:** a reviewer can see a high-risk action become `approval_required`, approve the exact action, and see the evidence event appear.

## Milestone 2 — Real workspace foundation

**Goal: make the control plane multi-user and durable.**

- [ ] Select PostgreSQL schema and migration workflow.
- [ ] Add workspace, user, role, agent, policy, decision, approval, and ledger tables.
- [ ] Add server-side authentication and workspace-role authorization.
- [ ] Persist action decisions (execution contract done: single-use, digest-bound execute endpoint).
- [ ] Add an agent registry screen with L0–L4 authority controls.

**Definition of done:** data survives restart; users cannot read or approve another workspace’s actions; suspended agents are blocked at the policy endpoint.

## Milestone 3 — OpenAI usage and budget control

**Goal: convert the budget model into real provider evidence.**

- [x] Add an OpenAI Responses adapter using `OPENAI_API_KEY` only on the server.
- [ ] Configure a versioned rate card per supported model/tool.
- [x] Reserve budget before dispatch; reconcile provider usage after response.
- [ ] Add hard limit, soft alert, and agent-level budget controls.
- [ ] Build a cost explorer that distinguishes provider usage from MAIAM estimates.

**Definition of done:** a real provider response produces traceable usage, a reconciled estimate, a ledger event, and a hard block when a configured cap would be exceeded.

## Milestone 4 — Subscription and entitlement

**Goal: enable test-only self-serve access safely.**

- [x] Create Mollie test-mode payment and checkout session.
- [x] Store pending payment state and correlation IDs (in memory).
- [ ] Validate webhook authenticity and fetch/verify final provider status.
- [ ] Grant a time-bound workspace entitlement only after verification.
- [ ] Add test cases for paid, failed, cancelled, replayed, and forged webhook scenarios.

**Definition of done:** no browser return URL can grant access; a verified Mollie test webhook creates an auditable entitlement.

## Milestone 5 — Launch hardening

**Goal: make the demo trustworthy and easy to understand.**

- [ ] Seed a realistic three-agent scenario with different authority levels.
- [ ] Add mobile, keyboard, and screen-reader validation.
- [ ] Add error, loading, empty, suspended, and over-budget states.
- [ ] Write operator runbook and threat model (demo script done: `npm run agent`).
- [ ] Record a two-minute launch video focused on one complete protected action.

**Definition of done:** a new teammate can run the app, understand the control map, execute the demo path, and explain its safety boundary in under five minutes.

## Team work lanes

| Lane | Owns | Avoids |
| --- | --- | --- |
| Control plane | Registry, policy, approvals, ledger, database | UI-only authorization. |
| Provider & cost | OpenAI adapter, rate cards, reservations, reconciliation | Keys in browser/client code. |
| Product surface | Control map, agent registry, approvals, cost explorer | Generic dashboards and gradients. |
| Billing | Mollie test checkout, webhook verification, entitlement | Live payments before explicit approval. |
| Quality | Tests, accessibility, threat model, demo script | Rewriting unrelated areas. |
