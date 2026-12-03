# MAIAM Execution Plan

Use this file for implementation steps and their acceptance checks. [ROADMAP.md](ROADMAP.md) sets milestone order. [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md) defines how to research, build, verify, review and record the work. [REVIEW_CONTEXT.md](REVIEW_CONTEXT.md) is the entry point for independent review.

## Current focus · standalone MAIAM

The first proof is a single leaver case. Read one SaaS workspace, confirm an account link, have the app owner remove access, reread the same account, and export the evidence. The AI-agent runtime remains available as a separate capability.

| Slice | Status | Next work and acceptance |
| --- | --- | --- |
| Identity preview | Fixture-tested locally | The owner can compare a roster with supplied accounts or an exact saved Slack read. The preview shows source, time, status, and duplicate or leaver signals. |
| Provider observation | Fixture-tested locally | Connections shows account type, role, status, snapshot age, email coverage and distinct credential and permission errors. Disconnection preserves evidence. Reconnection verifies the intended workspace. The authorized sandbox run and OAuth setup are still ahead. |
| Confirmed account link | Fixture-tested locally | The owner confirms a unique suggestion for an active non-privileged Slack member from a fresh read. SQLite records the review. Correction and subsequent lifecycle actions are future work. |
| Evidence-backed leaver case | Fixture-tested through export | A confirmed active Slack account can receive a manual owner task and be rechecked against a post-task Slack sync. The owner can download one scoped evidence report. |
| Pilot readiness | Part 1 fixture-tested | Local workspace storage is separate when explicitly configured. Verify sign-in, roles, membership, protected credentials, OAuth, retention, and restore before using customer data or implementing automated writes. |
| First provider write | Later | If pilot demand warrants it, bind an approval to one operation on one sandbox account and reconcile uncertain outcomes before retry. |

### Active slice · Replica track, Connections catalog and guided Connect Slack (2026-12-02)

**Operator outcome.** On Connections, the owner sees each tool as a card with Corma's states (Connected, Invalid credentials, Needs configuration, Available, Unavailable), what MAIAM can read, "Last data collected" and a plain reason when something is wrong. A "Connect Slack" panel lists the setup steps and checks each one against the real read: token present, Slack accepts it, workspace read, `users:read`, `users:read.email`, and email visibility. Each failed check says what to fix.

**Data source.** The existing `GET /api/workforce/slack` state (configured, error, disconnected, snapshot with workspace, scopes, emailVisibility, accounts). No server change. The token stays in `MAIAM_SLACK_TOKEN` on the server and is never typed into the page.

**Design choices.**
- State and check logic is one pure module, `public/connections.js`, so `npm test` can cover it and the page only renders it.
- Slack states: no token → Needs configuration; Slack rejected the token → Invalid credentials; missing permission, wrong workspace or a failed read with no earlier read → Needs configuration; token present with no read yet, or disconnected → Available; a complete read exists → Connected (a later failed sync keeps Connected and shows the reason).
- Google Workspace, Microsoft Entra ID, Okta and GitHub show **Unavailable** ("Planned. Not built yet.") because they cannot be connected. The label Available is kept for a tool that can be connected now.
- Corma's own connect and detail screens are not in our screenshots. This is built from the docs and the roadmap vocabulary, with MAIAM wording.

**Files.** `public/connections.js` (new), `public/app.js`, `public/index.html`, `public/styles.css`, `src/server.js` (allow the new static file), `test/connections.test.js` (new), `ui-test/click-through.spec.js`.

**Acceptance.**
1. Unit tests: every state, every check outcome, scopes unknown (header missing) is not reported as granted.
2. Real-click UI tests on the sample workspace: five cards render with the right states; Slack shows Connected with workspace and Last data collected; a read missing `users:read.email` shows the fix; no token shows Needs configuration; disconnect turns the card to Available.
3. `npm test`, `npm run test:ui`, `npm run check:encoding` pass.

**Not covered here.** Live Slack (owner's own workspace) and OAuth install. The token route is used first.

**Status (2026-12-02): built, fixture-tested.** 63 server tests and 12 real-click UI tests passed, encoding check clean. Not yet verified against a real Slack workspace, by screenshot review, or by a screen-reader pass. Waiting on the owner: live Slack test, then the token-versus-OAuth decision, then whether to commit. Details in `BUILD_LOG.md`.

**Audit (2026-12-02).** `AUDIT-2026-12-02.md` re-ran all gates (63 and 12 pass, encoding clean). It found no critical defects and six medium ones (POST origin check, token-bound state, disconnected plus error state, preview account limit, Corma card anatomy, no-token state mapping). The next slice fixes them before the live Slack test (see `NEXT-CHAT.md`).

**Owner decisions (2026-12-02).** No Slack token shows Available with the reason "No token on the server" (finding 6). The identity preview keeps its 1,000-account limit, and Connect Slack gains a seventh check, "Accounts within preview limit (N of 1,000)" (finding 4). The first live Slack test uses the server token, not OAuth. Work is committed on `feat/workforce-connections` (`3abccd5`, `a3dea35`) and pushed to the private GitHub repo (finding 17).

### Next implementation slices

**Direction (decided 2026-12-02, replaces the replica track).** Copy Corma's operator patterns, not its breadth, and win on proof, roles and agent governance. Applications inventory, Corma-style spend, the workflow canvas, bundles and Slack-native requests are dropped from the near-term plan. Order, one slice at a time with the full loop:

1. **Audit finding 1 (A1). Done 2026-12-02.** Writes whose `Origin` or `Sec-Fetch-Site` is not this server are refused with 403. See `BUILD_LOG.md`.
2. **P0-C · Connection card and consent panel. Built 2026-12-02 (C1), fixture-tested; A2's token binding is not built.** Findings 2, 3, 5, 6, 7, 8, 9, 10 and the seventh check (finding 4). Workspace subtitle, read/write chips, failure border, last check and one plain reason (raw error only behind "details"), **Retest** (re-sync) plus reconnect guidance on Invalid credentials, a consent panel stating what MAIAM reads and never writes. Corma already shows reads and writes before connecting; MAIAM's difference is confirming each scope was granted (`CormaResearch/EVIDENCE-BRIEF.md`).
3. **Chapter 1 Part 4 · Live Slack test. Done 2026-12-03** on the owner's Cwelo workspace: Connected, 7 of 7 checks, scopes returned by real Slack, members listed. Spare-user deactivate check deferred (no spare human account; optional Grok-assisted later).
4. **P0-A · Offboarding board. Built 2026-12-03, fixture-tested.** Steps with Pending / Running / Done / Failed / Unverified / Verified; **Retry step** and **I did this manually**; board counts Upcoming / Ongoing / Needs attention / Verified. Unreadable means Unverified; manual never invents Verified.
5. **P0-B · Unmatched-accounts queue.** Count chip, filters, bulk match of unique exact-email suggestions with a preview, empty state with the last read time.
6. **P0-D · Sign-in and roles** (Chapter 4 Part 2, item 1 below): owner, reviewer, viewer, auditor; permissions page; disabled-with-reason buttons.

Every new write records the acting user from slice 1 on. Detailed acceptance criteria: `CormaResearch/MAIAM-BUILD-PROMPT.md`. Evidence: `CormaResearch/EVIDENCE-BRIEF.md`.

0. **Replica track (decided 2026-12-01, superseded 2026-12-02).** Shell, workforce Overview, a real-click UI suite (`npm run test:ui`), scheduled Slack re-sync (off by default) and `LESSONS.md` are done. The remaining replica pages are replaced by the order above.
1. **Chapter 4 Part 2 · Authenticate and authorize.** Define the sign-in integration and derive workspace membership and roles on the server. Test positive and denied actions for each role against the separate workforce stores.
2. **Chapter 1 Part 4 · Live Slack sandbox.** When authorized, verify read scopes, account shapes and exact-account readback in a test workspace. Retain fixture and live results separately.
3. **Chapter 4 · Pilot controls.** After the storage boundary, add authenticated workspace membership and roles, protected credentials and workspace-bound OAuth. Test retention and restore before using customer data.

Use the existing Node 22 server, dashboard, and local test tools. Add persistence and isolation where a milestone needs them. Put one combined API and UI user path in scope at a time. The archived section below records earlier decisions and historical commands.

## Chapter 1 · Connect and observe

Show an operator who is in Slack, what the connection covered, and what to do when a sync or connection needs attention.

| Part | Brief | Status |
| --- | --- | --- |
| **1 of 4 · Account type and role** | Show guest type and privileged role alongside lifecycle status. | Done with fixtures and browser QA |
| **2 of 4 · Sync diagnostics** | Show snapshot age, email coverage, and actionable credential and scope errors. | Done with fixtures and Playwright |
| **3 of 4 · Disconnect and reconnect** | Recover from the wrong workspace or retire a connection while retaining prior evidence. | Done with fixtures and Playwright |
| **4 of 4 · Slack sandbox** | Check permissions, member shapes, and sync behavior in an authorized Slack test workspace. | Done 2026-12-03 on Cwelo (Connected, 7/7). Spare-user deactivate deferred. |

### Part 1 of 4 · Slack account type and role

**Operator outcome.** In Connections, an owner can distinguish a guest, workspace admin and primary owner from an ordinary member while still seeing whether each account is active or deactivated.

**Handoff.** The current branch already has uncommitted reader, snapshot, UI and test changes. Read the latest build-log entry and compare the scoped diff with the intended edits before changing an overlapping path.

1. Trace normalized accounts through [the Slack reader](src/slack-reader.js), the snapshot response and [the Connections table](public/app.js). Use Slack’s documented guest and privilege flags and keep the existing lifecycle field. Show **Unknown** for old snapshots or when the source cannot establish role or type. An ordinary member label requires evidence in the current provider record. Start with the official sources under “Connections” in [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md).
2. Verify fixture cases for a regular member, single-channel and multi-channel guests, admin, owner, primary owner, and a deactivated privileged account. Verify the table renders older snapshots with unknown metadata. Confirm that role or guest labels neither approve a person link nor change any access.
3. Run the Slack reader checks and `npm test`, then walk a successful fixture sync and a failed refresh in the browser. Record the diff, findings, and actual checks in [BUILD_LOG.md](BUILD_LOG.md). Follow with snapshot age and recovery as separate small changes under the same milestone.

The reader fixtures, the 40-test suite, and a browser walkthrough passed. The browser checked unknown metadata in a legacy snapshot, the type and role labels after a sync, and retention after a failed refresh. Live Slack remains unverified.

### Part 2 of 4 · Slack sync diagnostics

Connections shows the age of the last complete observation, a warning at 24 hours, email coverage, and specific guidance for rejected credentials and missing permissions. The previous complete observation stays visible on failure. Playwright exercised keyboard sync, disabled controls during refresh, both error states, and a successful retry through import and identity preview.

### Part 3 of 4 · Disconnect and reconnect

Disconnect archives the last complete snapshot and pauses sync. Reconnect reads only after the token passes the provider workspace ID check. The HTTP tests covered a sync racing with disconnection, recovery after restart, archived evidence and an unaffected agent ledger. The sample workspace passed disconnect, wrong workspace ID, and correct reconnect in Playwright.

### Part 4 of 4 · Slack sandbox

Verify actual permissions, member shapes and read results in an authorized test workspace. Repeat a successful read and a failure to confirm the app retains and explains the last good observation.

## Chapter 2 · Match and flag a leaver

| Part | Brief | Status |
| --- | --- | --- |
| **1 of 3 · Employment status and end date** | Flag a roster departure with a supplied account marked active. | Done with fixtures and Playwright |
| **2 of 3 · Snapshot provenance and matching coverage** | Preview stored observations by reference, keep source and time, flag duplicate accounts, and cover a larger account set. | Done with fixtures and Playwright |
| **3 of 3 · Confirm a link** | Save the reviewer, person, scoped provider account, mapping version and fresh observation. | Done with fixtures and Playwright |

The preview treats a reported departure with no date or an earlier valid date as a signal. A supplied end date of today or later, an invalid date, or a conflicting match suppresses the signal. The date comparison uses UTC for the local preview. Confirm the pilot’s HR effective-date semantics before using the signal to start a workflow.

Part 2 uses the owner-only preview with a reference to the exact complete Slack read. It shows workspace and observation time, labels supplied and observed rows, and sends duplicate active candidates within one connection to review. A stale, failed, superseded, or retired read requires refresh or reconnect. Saved reads support up to 1,000 accounts per preview. The supplied roster and supplied account lists retain their 200-row limits.

Part 3 saves an owner-reviewed link to an active regular Slack member from a fresh saved read. It records the roster person ID, scoped Slack account, matching evidence, mapping and roster fingerprints, reviewer and timestamps. A new read invalidates proposals from the earlier read. Persisted links survive restart. Confirming a link is a local decision and does not perform an offboarding action.

## Chapter 3 · Verify a manual leaver case

| Part | Brief | Status |
| --- | --- | --- |
| **1 of 3 · Create an owner task** | Save a task for the departed person and confirmed active account. Show who owns it and that removal is pending. | Done with fixtures and visual browser QA |
| **2 of 3 · Verify the outcome** | Check the same account after the owner acts. Distinguish owner confirmation, provider verification, still-active access, and an unavailable read. | Done with fixtures and visual browser QA |
| **3 of 3 · Export the evidence** | Export scope, decision, observed states and unresolved exceptions. Walk the whole case through the browser. | Done with fixtures and visual browser QA |

Part 1 proof: after confirming a fresh active Slack account for a departed person, the local owner creates one task for that exact account. Keep the task visible after a refresh and restart, record the original read and assigned reviewer, make duplicate submissions harmless, and reject change or expiry between preview and creation. The status is awaiting removal. Scope: preview signal, SQLite record, owner-only routes, Identity preview UI, HTTP and browser verification.

Part 3 proof: download one owner-authorized JSON file from that task. Scope the report to the exact connection and account, include the recorded link decision, task initiation, owner confirmation, latest provider readback, unresolved status, and ordered task evidence. Use an explicit field allowlist and distinguish samples from live observations. Verify resolved and unresolved exports, account isolation, and unauthorized access. Scope: `src/server.js`, `src/persistence.js`, `public/app.js`, and the relevant tests.

For the first offboarding workflow, a known active account can get a removal task. If the connection cannot read the account, keep the outcome open and give the app owner a task to check its access. Record any owner confirmation as such. Only a successful provider read that establishes the intended account state counts as provider verification.

## Chapter 4 · Make it pilot-ready

| Part | Brief | Status |
| --- | --- | --- |
| **1 of 4 · Isolate local workforce storage** | Bind a dedicated SQLite database to a server-owned workspace. Verify overlapping records, wrong workspace binding, and legacy and demo compatibility. | Done with fixtures and browser compatibility QA |
| **2 of 4 · Authenticate and authorize** | Add real sign-in and server-derived membership and permissions. Test two workspaces and at least an operator and a restricted role through the normal entry points. | Planned |
| **3 of 4 · Connect Slack as a workspace** | Bind OAuth to the authorized workspace and protect, rotate and revoke credentials. Check scope diagnostics and the recovered connection. | Planned |
| **4 of 4 · Prove recovery and pilot readiness** | Test retention, snapshot backup and restore, and the connected workflow and failure cases as a named operator. | Planned |

Part 1 scope is `src/server.js`, `src/persistence.js`, `test/server.test.js` and local setup documentation. This slice deliberately keeps a single local owner per server. It uses a new dedicated file when configured, with no automatic transfer of the existing database. A test workspace is never selected by a browser parameter. The local result is groundwork for Part 2 tenant authorization.

## Chapter 5 · Automate one allowed write

| Part | Brief | Status |
| --- | --- | --- |
| **1 of 3 · Verify the capability** | Pick one sandbox operation that the pilot needs. Prove plan, credential and provider support in the intended workspace. | Conditional on Phase 1 pilot need |
| **2 of 3 · Bind and dispatch** | Bind the owner approval to the exact, current account and action. Persist intent before dispatch and test duplicate submits and drift. | Planned |
| **3 of 3 · Reconcile and verify** | Check ambiguous outcomes before retrying. Record the exact provider result and unresolved access. | Planned |

## Archived status: `feat/mvp` (2026-11-28)

Historical record. Use the current section above for implementation, branch and release decisions.

`feat/mvp` sits on top of all three earlier branches, so **one PR `feat/mvp → main` merges everything**. Delete `docs/launch-pack`, `feat/policy-core` and `feat/dashboard-shell` after it merges.

| Phase | State |
|---|---|
| P0 integrate | README, `.gitignore`, `.env.example` done. CI not added yet |
| P1 control plane | **Done.** D1–D8, D10, D11 fixed; 17 baseline tests |
| P2 persistence | **Done.** Built-in `node:sqlite`; agents (hashed keys only), decisions, ledger, and budget state survive restart; 18 tests |
| P3 OpenAI + budget | **Done.** Responses API adapter, reserve-before-dispatch, labelled simulator without a key |
| P4 Mollie | **Done (test mode).** Server-side status fetch; live keys refused. Real run needs `MOLLIE_TEST_API_KEY` |
| P5 dashboard | **Done.** Real data only, gate, kill switch, ledger export |
| P6 demo | **Done.** `npm run agent` walks the full story (see README) |
| New | Sub-agent delegation (no privilege escalation) and a cascading kill switch |

Next, in order: second-provider adapter (same budget/ledger path) → CI → MCP gateway mode → SSO.

The audit below is kept as the record of what was fixed.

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
