# MAIAM Execution Plan

## Current status (2026-11-28)

MAIAM is **demo-ready locally**. The product proves one company rule can govern agent actions across framework wrappers, with server-side identity, policy, approvals, budgets, and one audit ledger.

| Phase | State |
|---|---|
| P0 documentation and CI | **Done.** README, environment guide, CI on Node 22, pitch deck, and demo materials |
| P1 control plane | **Done.** Server-owned identity, tool contracts, policy decisions, exact-action approvals, execution gate, and denials with evidence |
| P2 persistence | **Done.** Built-in `node:sqlite` preserves hashed agent identity, policy versions, decisions, ledger, and budget state after restart |
| P3 AI usage and budgets | **Done.** OpenAI Responses adapter plus a second-provider adapter, reserve-before-dispatch, and separate provider usage / MAIAM estimate fields |
| P4 Mollie | **Implemented for test mode.** Live keys are refused; a real test checkout needs `MOLLIE_TEST_API_KEY` and an authorised webhook setup |
| P5 authority surface | **Done.** Dark access map, agent registration, policy visibility, approvals, spend, audit log, tool revocation, and cascading kill switch |
| P6 framework proof | **Done.** OpenAI function-tool and Python/custom wrappers use the same governed action gateway and fail closed |
| P7 MCP gateway | **Done.** MCP calls pass through the same server-side decision gate |

Next: credential custody for real business connectors, owner policy editing, SSO and workspace tenancy, then deployment resilience. These are production-hardening tasks, not claims made by the current demo.

The audit below is a **historical record** of the earlier codebase. It documents the defects that led to this plan; it is not the current product status.

Audited 2026-11-28 against `feat/dashboard-shell` (tip of the stack). Every defect below was reproduced against the running server, not inferred. Requirements live in [PRODUCT_REQUIREMENTS.md](PRODUCT_REQUIREMENTS.md), the demo contract in [COMPETITION_RULES.md](COMPETITION_RULES.md), engineering rules in [AGENTS.md](AGENTS.md). This plan does not restate them; it says what is done, what is broken, and who builds what next.

## 1. Where the repo actually is

`main` holds only the initial README. All work sits on three **stacked** branches (linear history, no PRs, nothing merged):

```
main ─ docs/launch-pack ─ feat/policy-core ─ feat/dashboard-shell
        (docs only)        (policy engine)    (registry, ledger, budget, server, UI)
```

Built and passing (`npm test`: 10/10): policy engine with canonical action digest, agent registry, hash-chained in-memory ledger, budget reserve/reconcile module, and a dashboard that drives evaluate→approve through a small HTTP server.

Not built at all: action execution, OpenAI integration, budget wiring into the server, Mollie, persistence, auth, CI, `.gitignore`, `.env.example`, a real README.

Of the 7 required demo steps in COMPETITION_RULES, **steps 1–3 work, step 4 is half there (approval is recorded, nothing executes), steps 5–7 are not demonstrable.**

## 2. Verified defects

| # | Severity | Defect | Evidence |
|---|---|---|---|
| D1 | High | **Anyone can approve.** `approverId` comes from the request body; the agent can approve its own action. | `POST /api/policy/approve {approverId:"agent_support"}` → 200 |
| D2 | High | **Approvals replay.** Approving an already-approved decision succeeds again and writes a second audit event. No reject path exists. | second approve → 200; audit shows two `approval_recorded` |
| D3 | High | **Nothing is gated.** `mayExecute` is computed but no endpoint executes a tool, so "execute only after approval" is untested and unenforced. | no execute route in `src/server.js` |
| D4 | High | **Denials leave no evidence.** Unknown agent, undeclared tool, and malformed requests return 400 with no audit event. Violates "record every material transition". | unknown agent → 400, ledger unchanged |
| D5 | High | **Risk is client-asserted.** Rules match on `action.risk`, which the caller supplies. An agent can downgrade its own risk to dodge a rule. Today it fails closed only because the demo has one rule. | rules match `action.risk` in `policy-engine.js` |
| D6 | Medium | Mascot image 404s. Static serving is a 3-entry allowlist that omits `/assets/*`. | `GET /assets/maiam-sentinel.png` → 404 |
| D7 | Medium | **Dashboard shows invented data as live**: €18.42 spend, "Research Scout", "Finance Watch", L0–L3 levels, owner "Gunadeep". Contradicts the rule that figures be labelled by source. | hardcoded in `public/index.html` |
| D8 | Medium | Malformed input leaks internals (`Cannot read properties of undefined`); no body size limit; static `readFile` has no error handling, so one failure is an unhandled rejection. | `POST {}` → TypeError text |
| D9 | Medium | All state is in memory (decisions, registry, ledger, budget). A restart erases the audit trail. | `Map`/array fields |
| D10 | Low | `canonicalize` is copy-pasted in `policy-engine.js` and `audit-ledger.js`. Divergence would silently break digests. | two identical 25-line functions |
| D11 | Low | `pendingActions` grows without bound; expired decisions are never purged. | `server.js` |
| D12 | Low | `styles.css` is 13 lines of minified-style rules; unreviewable and a merge-conflict magnet for the two people touching the UI. | `wc -l` |
| D13 | Low | Ledger `verify()` cannot detect truncation of the tail. Fine for a prototype; the UI must not say "tamper-proof". | `audit-ledger.js` |

## 3. Phases

Order matters: P0 and P1 unblock everyone else. P2–P5 can run in parallel once P1 merges, because they own different files.

### P0: Integrate and set the floor (1 person, ~1 hour)

- Fast-forward `main` to `feat/dashboard-shell` (history is linear, so there is nothing to resolve). Keep the three branch names as tags if the team wants provenance.
- Add `.gitignore` (`node_modules`, `.env*` except `.env.example`, `*.log`, `.qodo`).
- Add `.env.example` listing **names only**: `PORT`, `OPENAI_API_KEY`, `MOLLIE_TEST_API_KEY`, `MOLLIE_WEBHOOK_BASE_URL`.
- Replace README with: what it is, `npm start`, `npm test`, env var names, the demo script (see P6).
- CI: one GitHub Actions job running `node --test` on Node 22. No dependencies exist, so no install step.

Done when: `main` runs and tests pass from a fresh clone.

### P1: Make the control plane honest (backend lane, blocks everything)

Fixes D1–D5, D8, D10, D11. Files: `src/server.js`, `src/policy-engine.js`, `src/agent-registry.js`, new `src/canonical.js`.

1. **`src/canonical.js`**: one `canonicalize`/`digest`; both modules import it (D10).
2. **Server derives risk**: registry holds a per-tool risk catalogue; the policy engine reads risk from it and ignores `action.risk` (D5).
3. **Approver authorization**: only the agent's registered `ownerId` may approve, never the agent itself. Until real auth exists, take the caller from a server-configured demo session, not the body (D1). Document this as the stand-in for auth.
4. **Decision state machine**: `pending_approval → approved | rejected | consumed | expired`. Approve and reject are valid only from `pending_approval`; a second call returns 409 (D2). Add `POST /api/policy/reject`.
5. **Execute endpoint** `POST /api/actions/execute`: re-checks `mayExecute` against the stored action, marks the decision `consumed` (single use), runs a stub tool adapter, logs `execution_attempted` and `execution_result` (D3). A blocked, unapproved, expired, or altered action must return 403.
6. **Audit every outcome**, including blocked, unknown agent, undeclared tool, and rejected input, with the correlation ID (D4). Invalid requests get a generic client message; details go to the ledger.
7. **Request hardening**: request schema validation, 64 KB body cap, try/catch around static reads (D8). Purge expired decisions on each evaluate (D11).

Tests to add (the narrowest set that fails if the logic breaks): self-approval rejected; double approve → 409; execute before approve → 403; execute after args change → 403; execute twice → second 403; risk downgrade ignored; denial writes an audit event; oversized body → 413.

Done when: all eight pass and demo steps 1–4 hold end to end.

### P2: Persistence (backend lane, after P1)

Fixes D9, D13. Use `node:sqlite` (built into Node 22.15, so no dependency). Tables for agents, decisions, and an append-only `audit_events` with `previous_hash`. Keep the in-memory classes as the interface; swap their storage. `verify()` additionally checks the latest `sequence` and `eventHash` against a stored head so truncation is detectable. Test: restart the server, confirm the chain still verifies.

### P3: OpenAI usage and budgets (cost lane, after P1)

Files: new `src/openai-usage.js`, `src/rate-card.js`; wires `src/usage-budget.js` into the server.

- Budget limits and a dated, versioned rate card come from config, not code.
- Flow: reserve worst case → dispatch → reconcile from `response.usage` → ledger events `usage_reserved`, `usage_reconciled`, `budget_warning`, `budget_blocked`.
- Use the OpenAI **Responses API**. The client is injected, so tests use a fake and **no paid call happens without explicit authorization** (AGENTS.md).
- Store provider-reported tokens and the MAIAM estimate as separate fields, never summed.
- `GET /api/budget` returns both labelled figures; the dashboard reads this endpoint (replaces D7's €18.42).
- Test: reservation blocks when the limit would be exceeded; reconciliation uses returned usage; the estimate cites its rate-card version.

### P4: Mollie test checkout (payments lane, after P1)

Files: new `src/mollie.js`, `src/entitlements.js`.

- Refuse to start the payments module unless `MOLLIE_TEST_API_KEY` starts with `test_`.
- `POST /api/checkout` creates a payment and returns the provider checkout URL.
- Webhook: Mollie sends only a payment ID, so the handler **fetches the payment from Mollie and reads its status**; the request body is never trusted. Grant the entitlement only when the fetched status is `paid`. The return URL changes nothing.
- Ledger events `payment_created`, `payment_status_verified`, `entitlement_granted`.
- Tests with a fake Mollie client: webhook with a forged ID → no entitlement; status `open`/`failed` → none; `paid` → granted once (idempotent on replay).
- A real test-mode run needs the key and a public webhook URL (tunnel). That is non-production setup the owner must authorize; do not deploy.

### P5: Dashboard tells the truth (UI lane, after P1; P3 for the budget panel)

Files: `public/*`. Fixes D6, D7, D12.

- Serve `public/` through one static handler with a path-traversal guard, replacing the allowlist (D6).
- Delete hardcoded identities, spend, levels, and the owner name. Populate from `GET /api/agents`, `GET /api/budget`, `GET /api/audit` (D7). Empty states stay on-brand.
- Show all three decision states (allow / block / approval_required) and a reject action.
- Ledger panel: filter by agent and correlation ID, show event hash prefix, "Export JSON" button. Label the chain "hash-linked", never "immutable" or "tamper-proof".
- Split `styles.css` into readable rules (one declaration per line) before anyone else edits it (D12).
- Brand check: ink black, off-white, one accent. The current purple glow shadows (`box-shadow ... #8c63ce16`) should go. COMPETITION_RULES asks for restraint.

### P6: Demo and submission (everyone, last)

- Scripted demo `npm run demo` (or a documented curl sequence) that walks COMPETITION_RULES steps 1–7 and prints the correlation ID to find in the ledger.
- Claims check: every sentence in README and UI must be backed by a passing test or be removed. Compare against the "Scope boundaries" paragraph in COMPETITION_RULES.
- Run the full suite and record anything not run (for example, live OpenAI and Mollie calls) in the README.

## 4. Lanes and file ownership

Most of the sloppiness came from several people editing the same files. Each lane owns its files; anything else goes through the owner.

| Lane | Owns | Starts after |
|---|---|---|
| Backend (P1, P2) | `src/server.js`, `src/policy-engine.js`, `src/agent-registry.js`, `src/audit-ledger.js`, `src/canonical.js` | now |
| Cost (P3) | `src/usage-budget.js`, `src/openai-usage.js`, `src/rate-card.js` | P1 merged |
| Payments (P4) | `src/mollie.js`, `src/entitlements.js` | P1 merged |
| UI (P5) | `public/*` | P1 merged (budget panel needs P3) |
| Integration (P0, P6) | `README.md`, CI, `.env.example`, demo script | now / last |

`src/server.js` is the one shared hotspot. P3 and P4 add routes there. Each adds a single `routes/<name>.js` module and one registration line, so diffs stay small and disjoint.

## 5. Working agreements

- Branch per phase off `main`, one PR per phase, reviewed by someone outside that lane. No stacked branches again: stacking is why nothing has merged.
- A PR is not done until the tests listed for its phase exist and pass. "Works in the browser" is not evidence.
- Commits stay small, and messages say the user-visible effect (per AGENTS.md).
- No secrets in the repo, fixtures, or logs. No deploys, live payments, or paid API calls without the owner saying so.

## 6. Deliberately not doing

Real login/SSO, multi-workspace tenancy, a policy-authoring UI, refunds, invoicing, and any compliance claim. They are out of scope for the MVP per PRODUCT_REQUIREMENTS, and the demo does not need them. P1 item 3 uses a configured demo session as an honest placeholder rather than a half-built auth system.
