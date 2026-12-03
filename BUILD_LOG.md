# MAIAM Build Log

This is the operational handoff for people and coding agents. Append a dated entry for every focused slice and list the files it touched. Use the entry format in [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md). Keep credentials, owner links, and personal data out of the record.

## Working agreements

- Read `README.md`, `AGENTS.md`, and `ROADMAP.md` before changing code. The competition and original product requirements record the earlier runtime demo scope.
- Preserve the graphite, ivory, restrained violet, and black-cat identity. Keep authorization and evidence decisions on the server.
- Test new server security behavior in `test/server.test.js`. Run `npm test` and check affected user workflows before handoff.
- State verified facts and untested paths separately. Never describe the ledger as tamper-proof or immutable.

## 2026-11-28 — Baseline verified

**Branch checked:** `feat/mvp`

- Node 22.15.1 and the original 17 security tests passed.
- The simulator demo completed locally without an OpenAI key, payment key, deployment, or paid call.
- This workstation already has another process on port 3000. Run MAIAM on port 4317 here; do not stop or alter the unrelated process.

## 2026-11-28 — P2: SQLite control-plane persistence

**Branch:** `feat/persistence-sqlite` (from `feat/mvp`)

**Decision:** use Node 22's built-in `node:sqlite`, not an npm database package. The local database defaults to the gitignored `.maiam/maiam.sqlite`; `MAIAM_DB_PATH` can override it.

**Built:**

- Agent records and SHA-256 agent-key hashes persist. Plaintext keys are shown only at issuance and are never written to SQLite.
- Decisions persist with their original action, digest, state, and execution result. A consumed decision remains consumed after a restart.
- Audit events persist in sequence, retaining `previousHash` and `eventHash`; the existing verifier runs against the reloaded chain.
- Budget state persists with agents so a restart cannot silently remove agent cost limits, committed spend, or active reservations.
- The server opens the persistence store before seeding. It does not create a replacement `agent_support` identity when a database already contains one.

**Verification:**

- `npm test` — 18 passing tests.
- Restart test creates a temporary database, proposes a high-risk action, restarts the server, authenticates with the original agent key, confirms the decision remains available, confirms the ledger verifies, and checks the SQLite file does not contain the plaintext key.
- The full local demo completed against the persistent server: allow, model cost reservation/reconciliation, exact approval, changed-argument refusal, replay refusal, critical and undeclared blocks, pre-dispatch budget block, safe sub-agent delegation, and cascading suspension.

**Known boundary:** SQLite is a local durability mechanism for this hackathon demo. It is not multi-user tenancy, remote backup, or a compliance claim. Payment entitlement persistence and real SSO remain separate roadmap work.

**Next task:** add the Claude adapter to `src/llm.js` with the existing `generate()` return shape, then run it through the same MAIAM budget and ledger path.

## 2026-11-30 — Workforce IAM roadmap and engineering loop

**Branch:** `docs/workforce-iam-engineering` from `origin/main` at `e5c2a89`.

- Established workforce IAM as the first product and documented the compatibility boundary for the existing agent runtime.
- Defined the smallest end-to-end case and the evidence gates for sync, identity matching, verified offboarding, and a later provider write. Added shared Codex and Claude guidance for plan, do, check, act.
- Baseline on Node 22.15.1 passed all 27 tests. This change covers documentation. Workforce providers and the leaver path are planned milestones.

## 2026-11-30 — Standalone identity preview

- Made MAIAM’s first workforce path independent of other products. The local owner can preview pasted synthetic HR and app-account JSON. The preview suggests links and identifies discrepancies. It stores no result and calls no provider.
- Added a regression case for a shared email across distinct people, triggered by review research about duplicate records when sources overlap. The same check covers a renamed HR column, leap dates, conflicting manager references, scoped account IDs, and owner-only access.
- The focused server test, full suite (28 tests), and hidden Edge browser smoke passed. The browser checked owner entry, the example, normalized results, and invalid-input recovery. Provider authorization, real Slack reads, role isolation, and lifecycle execution are still unverified.

## 2026-11-30 — Read-only Slack connection

- Added an owner-only Connections screen and a Slack member reader with workspace verification, pagination, bounded retries, and server-side token configuration. The last complete observation persists locally, a partial read remains stale, and a database comparison prevents concurrent syncs from overwriting each other.
- The separate review found Slack app users were being mistaken for bots, invited and external users needed distinct handling, and account import replaced unrelated sources. Corrected the classifications and import behavior, and added classification and concurrent-sync regression checks.
- Fixture tests cover multi-page and missing-cursor responses, email-scope visibility, timeouts, rate limits, wrong workspace, failed reads, restart, owner access, and concurrency. A browser smoke used synthetic records to sync and preview accounts while preserving existing sources.
- Live Slack consent and provider behavior, OAuth installation, multi-user isolation, and lifecycle actions remain unverified.

## 2026-11-30 — Independent review follow-up

- Verified and fixed four inline findings. Connections discards superseded status responses. Replacing the preview input invalidates the pending result. A failed observation load leaves Slack sync available for retry. Department conflicts go to review with the candidate and match evidence intact.
- The full Node suite passed all 39 tests. A local UI harness forced out-of-order responses and a preview completing after its input was replaced. A browser walkthrough checked the conflicting and agreeing matches, then a fixture Slack sync and import.
- The updated plan prioritizes trusted Slack observations, a roster leaver signal, and manual owner removal with provider readback. Live Slack behavior, customer isolation and automated writes remain unverified.

## 2026-11-30 — Engineering loop and next-slice handoff

- **Baseline.** Continued `docs/workforce-iam-engineering` at `e5c2a89` with existing uncommitted workforce and review changes. This slice updated the operating documents.
- **Outcome and evidence.** Reuse the Corma screen and connector research to plan one operator outcome at a time. Checked Corma’s integration and failure guides and Slack’s member and user-object documentation for the next Connections slice. The local skill inventory confirmed the Ponytail archive, the Superpowers cache, the gstack reference and the Graphify CLI. The project has no generated graph.
- **Decisions.** Run Ponytail for each slice. Use one focused review or QA technique for the risk at hand. Keep this Markdown log and Git as the engineering record. Record each decision's evidence and what would justify changing it.
- **Files.** Added `ENGINEERING_LOOP.md` for the workflow and entry format. Updated `AGENTS.md` and `CLAUDE.md` for shared rules and handoff. Updated `PLAN.md` and `ROADMAP.md` for the next implementation and its research. Updated `REVIEW_CONTEXT.md` and `README.md` for orientation. Added this `BUILD_LOG.md` entry. Existing edits in those files predate this slice except for the listed portions.
- **Verification.** Ran `npm.cmd test` on the inherited implementation, with 39 passing tests. Checked documentation links and Git whitespace. The Slack account-type and role slice is planned.
- **Review.** A read-only Luna handoff check identified two gaps. The plan now calls out the dirty-tree boundary and explicitly distinguishes recorded ordinary members from unknown role or type.
- **Inherited paths for the next slice.** The untracked `src/slack-reader.js` and `test/slack-reader.test.js` contain the existing reader and fixtures. The modified `src/server.js` contains owner-only snapshot and sync routes with the retry fix. The modified `public/app.js` contains the Connections table, preview import and stale-response guards. The modified `test/server.test.js` contains the workforce preview, Slack persistence, concurrent-sync and load-failure tests. Compare current contents against these responsibilities when preparing a new diff.
- **Follow-up.** Start with the Slack reader and Connections table. Check guest type and privilege separately from lifecycle status, including older snapshots with missing metadata.

## 2026-11-30 — Slack account type and workspace role

- **Baseline and outcome.** Continued `docs/workforce-iam-engineering` at `e5c2a89` over the existing uncommitted connector and test work. An operator can now tell account type and workspace role apart from lifecycle status on Connections.
- **Decision.** Derive visible metadata from Slack's guest and privilege flags. Keep the strongest observed role. Use Unknown for legacy snapshots or insufficient evidence, and for workspace roles on external accounts. The existing snapshot store persists the extra fields. The identity preview still evaluates the same matching inputs. [Slack user object](https://docs.slack.dev/reference/objects/user-object/)
- **Files.** Updated `src/slack-reader.js` for normalization and `public/app.js` for table labels and legacy fallback. Added fixtures in `test/slack-reader.test.js` and extended the persistence and matching scenario in `test/server.test.js`. Updated `README.md` and `PLAN.md` for current behavior and next work, and added this `BUILD_LOG.md` entry.
- **Verification.** The new reader test first failed on missing fields, then passed. The full `npm.cmd test` suite passed all 40 tests. A local browser run showed Unknown on an older snapshot, used the keyboard to sync a guest, primary owner and deactivated admin, then verified that a failed refresh retained those rows.
- **Follow-up.** Start with age, coverage and actionable failure messages. The sandbox still needs to establish real account shapes, including Slack Connect and role-field visibility.

## 2026-11-30 — Slack sync diagnostics

- **Baseline and outcome.** Continued `docs/workforce-iam-engineering` at `e5c2a89` over the uncommitted Slack reader and Connections work. The operator can see how old the complete read is, how many observed accounts have email, and what to do when Slack rejects a sync.
- **Decisions.** Use a 24-hour freshness hint. Count email addresses in the last complete snapshot. Map documented Slack errors to safe app codes and preserve generic handling for unknown replies. Retain the previous snapshot when a refresh fails. [Slack auth.test](https://docs.slack.dev/reference/methods/auth.test/#errors) · [Slack users.list](https://docs.slack.dev/reference/methods/users.list/#errors)
- **Files.** Updated `src/slack-reader.js` for error classification, `public/app.js` for diagnostics and controls, and `public/styles.css` for the facts grid. Extended `test/slack-reader.test.js` and `test/server.test.js`. Updated `README.md`, `PLAN.md`, and this log.
- **Verification.** The error-code regression failed before implementation and passed afterward. `npm.cmd test` passed 41 tests. Playwright used the real UI, server and SQLite with fixture Slack responses. It verified age, coverage, keyboard sync, disabled controls while syncing, revoked token, missing permission, preservation of the prior rows, recovery, and import into the matching preview. Inspected the Connections screenshot after recovery.
- **Follow-up.** Implement disconnect and rebind, then validate the read path with an authorized Slack sandbox. Live Slack and employee onboarding or offboarding remain unverified.

## 2026-11-30 — Chapter 1, Part 3 of 4, and sample workspace

- **Outcome.** Added one-click access to the loopback sample workspace. Separated demo and regular session cookies so opening the demo does not replace the regular sign-in cookie. Disconnect archives the previous snapshot and pauses sync. Reconnect checks the expected workspace ID.
- **Files.** Added `scripts/workforce-demo.js` and the launcher in `package.json`. Updated `src/server.js`, `src/persistence.js`, `public/index.html`, `public/app.js`, `public/styles.css`, and `test/server.test.js` for the session and connection lifecycle. Updated `README.md`, `PLAN.md`, `ROADMAP.md`, `ENGINEERING_LOOP.md` and this log for chapter progress and handoff.
- **Verification.** The suite passed 44 tests including owner-only disconnect, restart, archived observation, previous ledger, and an in-flight sync losing to retirement. Playwright verified a sign-in-free demo load and both wrong and correct workspace IDs on reconnect.
- **Next proof.** Chapter 1 Part 4 is the authorized Slack sandbox read. The demo uses synthetic records and an in-memory database.

## 2026-11-30 — Chapter 2, Part 1 of 3

- **Outcome.** Preview accepts roster employment status and effective end date. It flags a departed roster person whose matching supplied account is marked active. An invalid or future date and a conflicting match do not produce the signal.
- **Files.** Updated `src/workforce-preview.js`, the example and roster table in `public/app.js`, `test/server.test.js`, `PLAN.md`, and this log.
- **Verification.** The HTTP test covered a departed person, deactivated account, future and invalid date, and unknown roster status. Playwright verified the example in the browser.
- **Next local build.** Use stored account observations with source and time, then address scale and duplicate matches before confirming links.

## 2026-11-30 — Manager source badge

- **Outcome.** Continued `docs/workforce-iam-engineering` at `e5c2a89` over the existing preview. The roster shows `From roster` beside a resolved manager or `Unknown` when a manager cannot be resolved. Invalid relationships still show their existing review message. The preview has no ongoing HR tracking.
- **Decision.** Keep the badge about source availability. When workflow tasks exist, show any configured fallback assignee on the task. Corma documents source and manual HR mapping plus distinct approval roles. Entra documents fallback reviewers for missing managers, and Okta documents fallback from a missing group or entitlement owner to an app owner. These sources support explicit roles and fallback routing. The badge is a MAIAM design choice. [Corma HR properties](https://support.corma.io/docs/administration/hr-properties) · [Corma approval flows](https://support.corma.io/docs/guides-and-how-to-s/how-to-set-approval-flows-for-access-requests-2) · [Entra fallback reviewers](https://learn.microsoft.com/entra/id-governance/entitlement-management-access-reviews-create) · [Okta approval sequences](https://help.okta.com/en-us/content/topics/identity-governance/access-requests/rcar-approval-seq-edit.htm)
- **Files.** Updated the manager cell in `public/app.js`, added the evidence-based pushback rule in `AGENTS.md`, and recorded this entry in `BUILD_LOG.md`.
- **Verification.** `npm.cmd test` passed all 44 tests. Playwright exercised the real preview with the keyboard and checked a resolved manager, a missing manager, and an unresolved reference with its review message. The sample uses local fixtures.

## 2026-12-01 — Chapter 2, Part 2 of 3 · Saved Slack reads

- **Outcome.** Continued `docs/workforce-iam-engineering` at `e5c2a89` over the existing uncommitted workforce work. Connections selects the exact saved read for the identity preview without copying rows into the editor. The preview shows workspace, read time, per-row source and account status. Other supplied connections still work. The backend rejects stale, failed, retired and superseded selections.
- **Decisions.** Reuse the saved snapshot and the existing 24-hour freshness threshold. Bind selection to the complete read's content. Keep the preview bounded to 1,000 saved Slack accounts plus 200 supplied accounts, and show up to 10 candidates per row with the remainder counted. Duplicate detection considers all active candidates within a connection. Use the Corma lifecycle research for the owner-task pattern. A missing read becomes an access check for the app owner, with any confirmation distinguished from provider verification.
- **Files.** Updated `src/server.js` and `src/workforce-preview.js` for read binding and matching, `public/app.js` and `public/index.html` for source selection and display, and `test/server.test.js` for the owner-gated HTTP regression. Updated `PLAN.md`, `ROADMAP.md`, `README.md` and this log.
- **Review.** A separate read-only Sol pass identified two gaps. The browser derives the reference from its visible selection, and duplicate detection includes shared-email candidates that overlap a uniquely matched account.
- **Verification.** All 45 tests passed on Node 22. Playwright exercised a simulated stale → sync → select → preview flow with 211 Slack accounts and a supplied account, a failed refresh, and recovery to supplied data. The sample on port 4325 also passed the sync and preview walkthrough after the test was updated to enter through the welcome screen. The real Slack sandbox remains pending.
- **Next.** Chapter 2, Part 3 is confirming a person-to-account link. Chapter 1, Part 4 separately needs an authorized test Slack workspace. Owner tasks and provider verification come after link confirmation.

## 2026-12-01 — Chapter 2, Part 3 of 3 · Confirm an identity link

- **Outcome.** The local owner can confirm one unique match to an active regular Slack member from a fresh saved read. SQLite keeps the exact account and person, decision evidence, mapping and roster fingerprints, reviewer, and times. A later preview shows the saved link or flags a mismatch for review.
- **Decisions.** Keep confirmation separate from offboarding. Use a short-lived signed proposal tied to the exact provider read and match. Verify owner session and current eligibility and insert only while the same read is current. Duplicate requests for the same link return its existing record. A different person for the same account requires a future correction workflow. Guests and privileged or unknown roles stay outside this first flow.
- **Files.** Updated `src/server.js`, `src/persistence.js`, `public/app.js`, `scripts/workforce-demo.js`, and `test/server.test.js`. Updated `PLAN.md`, `ROADMAP.md`, `README.md`, and this log.
- **Review.** Separate Sol passes checked the design and implementation. Malformed signatures now fail cleanly, the UI clears confirmation controls when a selected read changes, and each successful Slack read gets a distinct revision even when its contents are identical.
- **Verification.** All 46 tests passed. The HTTP regression checked owner authorization, modified proposals, competing links, duplicate submissions, restart, a superseded read and disconnect. Playwright checked the sample from sync through keyboard confirmation and reload, and confirmed that resync clears earlier confirmation controls until a fresh read is selected. The first browser run stalled on the animated welcome control. The keyboard walkthrough passed. Live Slack remains pending.
- **Next.** Chapter 3, Part 1 is creating an assigned offboarding task. Chapter 1, Part 4 separately needs an authorized Slack test workspace and a read-only token.

## 2026-12-01 — Chapter 3, Part 1 of 3 · Open an owner task

- **Outcome.** After opening an identity preview and confirming the exact Slack account, the local owner can create one offboarding task for a departed person. The task records the departure evidence and read, starts at `awaiting_removal`, and stays visible after disconnect. The owner is the sole authorized operator in this local build. No external action occurs.
- **Decisions.** Purpose-bind task and link proposals. The task insert compares both the original link and current read. Reuse the existing task on duplicate submission. Check both roster and account email fingerprints for new links. Legacy links require the original roster fingerprint for task creation. Keep older pending tasks visible. Combine source and status under the account ID to reduce table wrapping identified in visual QA.
- **Files.** Updated `src/workforce-preview.js`, `src/server.js`, `src/persistence.js`, `public/app.js`, `public/index.html`, and `test/server.test.js`. Updated `PLAN.md`, `ROADMAP.md`, `README.md` and this log. Visual evidence is in the workspace’s `MAIAM-Explained/Chapter-3-visual-QA` directory.
- **Verification.** Separate Sol reviews checked design and implementation. All 46 tests passed, including wrong proposal purpose, changed roster identity, unauthorized access, duplicate creation and SQLite restart. Playwright exercised sample sync → preview → confirm → create task → reload → disconnect. Inspected screenshots of the confirmation, task action and pending-task table. Live Slack remains pending.
- **Next.** Chapter 3, Part 2 is checking the same account and recording the observed outcome without mistaking an unavailable read for removal.

## 2026-12-01 — Chapter 3, Part 2 of 3 · Read back the outcome

- **Outcome.** The local owner checks the exact Slack workspace and account against a complete, fresh sync started after the task opened. The task distinguishes still active, explicitly deactivated and unavailable. An owner confirmation is separate. Task evidence and status updates are saved together in SQLite. The workforce screens use lighter cards within MAIAM’s graphite shell.
- **Files.** Updated `src/server.js`, `src/persistence.js`, `src/slack-reader.js`, `public/app.js`, `public/index.html`, `public/styles.css`, `scripts/workforce-demo.js`, `test/server.test.js`, `test/slack-reader.test.js`, `TEST-GUIDE.md`, `README.md`, `PLAN.md`, `ROADMAP.md` and this log.
- **Review.** A separate review found an initial unavailable read incorrectly advanced the task. The task now remains awaiting removal without an owner confirmation or decisive provider evidence. The in-flight sync guard applies to the single local server. The database also rejects task evidence when its checked snapshot changes before the write. [Slack user object reference](https://docs.slack.dev/reference/objects/user-object/#fields)
- **Verification.** All 47 tests passed after the review and demo changes. The first combined browser run reached owner confirmation but matched the wrong label. The corrected Playwright run completed sync, preview, link, task, unavailable read, still-active read, simulated removal, attestation, verification and reload. Inspected the connection, unavailable and verified cards in `MAIAM-Explained/Chapter-3-readback-QA`. The simulation route is unavailable in regular mode. Live Slack is pending.
- **Next.** Export the scoped task evidence in Chapter 3, Part 3.

## 2026-12-01 — Chapter 3, Part 3 of 3 · Export offboarding evidence

- **Outcome.** The owner can download one versioned JSON attachment for the exact Slack task account. It covers the identity decision, task initiation, owner confirmation, recorded provider result, unresolved reason and ordered evidence. Demo reports are marked `sample`. The export reports historical observations.
- **Decisions.** Read task, link and event history from the same SQLite snapshot. Allowlist evidence fields and omit names, email, roster data, credentials and unrelated records. Use the recorded opaque link reference and expose it under **Evidence reference** on the owner task so a recipient can ask the owner to reconcile the report to the roster person.
- **Files.** Updated `src/server.js`, `src/persistence.js`, `public/app.js`, `public/styles.css`, `test/server.test.js`, `README.md`, `PLAN.md`, `ROADMAP.md`, `TEST-GUIDE.md` and this log. Combined screenshots are under `MAIAM-Explained/Chapter-3-export-QA`.
- **Verification.** All 47 tests passed. HTTP coverage checked owner authorization, exact account and workspace scope, malformed query rejection, unresolved and verified reports, restart and minimization. A separate review prompted the owner-visible link reference. Playwright downloaded unresolved and resolved reports, matched the report to the UI reference, and replayed the case through reload. Visual QA separated the task actions so buttons wrap as units. Live Slack remains pending.

## 2026-12-01 — Phase roadmap and Chapter 4, Part 1 of 4 · Local workforce storage

- **Outcome.** Added four release phases to the roadmap with the current five chapters under Phase 1. Local synthetic workforce mode binds a dedicated SQLite file to a server-configured ID. The server routes Slack observations, links, tasks and evidence through that file. Evidence identifies the local workspace separately from Slack’s workspace ID.
- **Decisions.** Astra reviewed the roadmap and first Chapter 4 boundary. Keep a local server per workspace for this slice. Require both workspace settings and an owner token. Refuse a legacy or differently bound file. Keep the previous database intact. Real sign-in and membership remain Chapter 4 Part 2.
- **Review.** A separate Sol review caught mutable configuration leaking into evidence labels and a CLI fallback when a workforce variable was explicitly empty. Capture the ID at startup and reject incomplete settings. The new mode also rejects an empty owner token.
- **Files.** Updated `src/server.js`, `src/persistence.js`, `test/server.test.js`, `.env.example`, `README.md`, `PLAN.md`, `ROADMAP.md`, `ENGINEERING_LOOP.md`, this log and the workspace `MAIAM-RESUME.md` checkpoint. Saved browser evidence in `MAIAM-Explained/Chapter-4-compatibility-QA`.
- **Verification.** Luna checked the 47-test baseline. The final suite passed all 48 tests. The new HTTP test exercised two stores with the same provider and roster IDs, an unrelated session and input scope, separate tasks and exports, wrong binding, and restart. A local CLI smoke check verified correct configuration, a rejected partial configuration and initial owner access with no Slack token. Playwright replayed the sample through verification, evidence download and reload. Live Slack and customer authorization are pending.

## 2026-12-01 — Replica track, Slice 1 · Corma-structured shell and workforce Overview

- **Outcome.** MAIAM now opens on a workforce Overview with Corma's layout: grouped sidebar (Resources, Manage, AI agents, Settings), light card design, metric cards, pending-work cards and a connected-sources list. Every number comes from the saved Slack read or a recorded offboarding task. Items that need an HR source say so. Pages not built yet show a Soon tag. The previous agent overview moved to Agent overview (#agents). Offboarding labels now read Verified removed and Still active after task.
- **Decisions.** The user chose to build a Corma replica or better, one page at a time, with only Slack for now. The UI follows Corma's structure with MAIAM's own name and wording. This supersedes the roadmap line that a full replica is the wrong goal and the earlier keep-graphite rule in AGENTS.md. Kept hash routes #connections and #workforce so existing demo scripts still work. The Overview refreshes every 5 seconds and only re-renders when the data or the minute changes.
- **Files.** Updated public/index.html, public/app.js, public/styles.css, AGENTS.md, PLAN.md, TEST-GUIDE.md and this log.
- **Verification.** All 48 tests passed. Browser check against npm run demo: all nine routes and the unknown-hash fallback showed the right page, breadcrumb and active nav item. The Overview rendered 5 accounts, 4 active, 1 deactivated, a Stale badge for the 3-day-old sample read, and the account mix. Not yet checked: keyboard order and a screen reader pass. The browser pane is narrow, so the desktop layout was checked through emulation only. Live Slack remains pending.
- **Next.** Users and Groups with the person profile, then sign-in and roles through Settings → Admins before any pilot.

## 2026-12-02 — Replica track, fixes · Clear account status, stale Slack read recovery

- **Outcome.** The Slack accounts table shows Active or Deactivated badges instead of the raw word deleted, because Slack keeps deactivated members listed. Previewing against a Slack read that changed, expired or was replaced by a restart now selects the newest read and says so, instead of showing a dead read as selected plus the raw server error. Static files send cache-control no-cache so a stale script is not reused after an update.
- **Cause.** The selected read reference was only invalidated while the Connections page rendered. On Identity preview it stayed selected after a new sync, the 24-hour limit or a server restart, and the server correctly refused it with 409.
- **Files.** public/app.js, src/server.js and this log.
- **Verification.** All 48 tests passed. Browser run on the demo workspace: select read, sync again behind the page, paste a roster with a leaver, preview. First preview showed the recovery message. Second preview rendered the roster and account matches. No automated UI test covers this path yet. Live Slack remains pending.
- **Next.** Scheduled re-sync so the Overview stays current without a click.

## 2026-12-02 — Replica track, test tooling · Real-click UI suite

- **Outcome.** Added `npm run test:ui`: five Playwright checks that open the sample workspace, click like a person and fail on any page error, console error, failed request or unexpected HTTP error. Covers every sidebar link, Overview links, Slack sync plus simulated removal, the stale-read recovery, and bad roster input. Playwright is a dev-only dependency, approved by the user, and the shipped app still has none.
- **Why.** Earlier browser checks drove the page from scripts and used my own data, so a blocked button, stale script or stale read passed. Real clicks and a fresh server per test remove that.
- **Verification.** 48 server tests and 5 UI tests passed, three UI runs in a row. A deliberate break of the stale-read recovery made the stale-read test fail, so the suite can catch a regression. One unrelated test also failed in that mutated run, which I could not explain (the restored file had picked up a BOM, now stripped). It passed in all later runs. The suite does not click every button, because some would change data or disconnect the workspace.
- **Next.** Scheduled Slack re-sync, with a UI test added in the same slice.

## 2026-12-02 — Replica track, Slice 2 · Scheduled Slack re-sync, UI suite hardening, self-learning

- **Outcome.** The server can re-read Slack on a timer so the Overview and Connections stay current without a click. It is off by default. Set `MAIAM_SLACK_SYNC_MINUTES` (minimum 5) to turn it on. It never makes the first connection, only refreshes a workspace that is already connected, and stops on disconnect. Connections shows "Refreshes automatically" and the Overview source row shows "refreshes every X". The sample workspace takes `MAIAM_DEMO_SYNC_MS` so a UI test can watch a simulated removal appear with no Sync click.
- **Tradeoff.** Each refresh issues a new read reference, which invalidates a preview or task proposal that is open. The 5-minute floor, the off-by-default setting and the stale-read recovery message limit the impact. A longer-lived read reference is a later decision.
- **Self-learning.** Added `LESSONS.md` (eight rows: what went wrong, why, the rule, and what enforces it), the AGENTS.md rules "UI changes need real clicks" and "Learn from mistakes", and `npm run check:encoding` (`scripts/encoding-check.mjs`, `--fix` repairs damaged text). The checker found no damage in the repo.
- **UI suite.** Now six tests. The sidebar test failed once after an earlier pass. Cause: it read the metric count straight after the first card appeared, and `count()` does not wait. It now waits for four cards, and the default timeout is 10 seconds. The failure appeared once. Six later runs passed before the fix, so I could not reproduce it and the fix is a reasoned one, not a confirmed one. Three runs passed after it. Treat a repeat failure as unexplained.
- **Files.** src/server.js, public/app.js, scripts/workforce-demo.js, scripts/encoding-check.mjs, ui-test/click-through.spec.js, test/server.test.js, package.json, README.md, .env.example, AGENTS.md, LESSONS.md and this log.
- **Verification.** 49 server tests passed. 6 of 6 UI tests passed on every run after the fix. Live Slack remains pending.
- **Next.** Users and Groups page with the person profile, built one feature at a time.
## 2026-12-02 — Review fixes from CodeRabbit

- **Fixed (verified against the code first).** Slack rows count as active only when Slack sends `deleted: false`, otherwise `unknown`. The reader records the granted scopes (null when the header is missing) and treats a member whose `team_id` names another workspace as external. The preview says "deactivated" only when the record confirms it, and uses one eligible set (active or no status) for suggestions and duplicate-account conflicts, while departure still needs an explicitly active account. SQLite waits up to one second for a lock, and a write still blocked returns 503 with a retry hint. A new offboarding task and its `task_opened` event are saved in one transaction with a stable correlation ID, shown in the evidence export; a retry adds no second event. The Overview shows a dash, not 0, when there is no Slack read. The 1000px layout rules were being overridden by later desktop rules, so phones kept a 244px sidebar and the Connections page scrolled sideways. The sample workspace now sends `deleted: false`. README and REVIEW_CONTEXT describe what runs today. The concurrent-sync test releases its held read in a `finally`.
- **Not changed, with reasons.** (1) Shared sync marker: every write already compares the full stored Slack state, so a stale or concurrent write is refused, and two existing tests cover that on purpose. A shared marker would change that behavior, so it needs a decision first. (2) Binding proposals to a roster and mapping revision: the server stores no accepted roster, and the saved link is the governing record. It is insert-only, checked when a proposal is issued, and covered by the link digest. (3) Demo store: demo mode already refuses a database path and uses an in-memory store, with its own token. (4) Correcting a link made to the wrong person: this is a new feature (supersede a link, keep the original decision, handle a task already opened). It is recorded as a known gap, not built here.
- **Caveat.** Slack's documentation does not say whether `users.list` leaves out Slack Connect accounts. The foreign `team_id` check is defensive and untested against live Slack.
- **Verification.** 53 server tests and 8 UI tests passed. The new UI tests check 375px and 768px layouts on three pages, and the dash. The layout test failed before the CSS fix.

## 2026-12-02 — Replica track, Chapter 1 · Connections catalog and guided Connect Slack

- **Baseline and status.** The folder is not a Git repository from where I ran (`git status` fails), so no diff or commit was possible. Starting point: 53 server tests and 8 UI tests passing, per the previous entry.
  - *Correction (audit, 2026-12-02):* `MAIAM/` is a Git repository (hidden `.git`, branch `docs/workforce-iam-engineering`, remote `origin`, last commit `e5c2a89` on 2026-11-28). `git status` had been run from the parent folder. A diff was possible. Nothing from this or the earlier workforce slices is committed: 14 tracked files are modified and 15 paths are untracked.
- **Outcome.** Connections now opens with a card per tool using Corma's states: Connected, Invalid credentials, Needs configuration, Available, Unavailable. Each card shows what MAIAM can read, what it can change (Slack: nothing), "Last data collected" and a plain reason. A "Connect Slack" panel lists the five setup steps and runs six checks against the real read: token on the server, Slack accepts it, workspace name and ID, `users:read`, `users:read.email`, email addresses visible. A failed or doubtful check shows "What to fix". The existing Slack members card, sync, disconnect, reconnect and account table are unchanged below it.
- **How states are decided (a MAIAM choice, not copied from Corma).** Rejected token: Invalid credentials. No token, missing permission, wrong workspace, or a first read that failed: Needs configuration. A complete read exists: Connected, and a later failed sync keeps Connected with the reason. Token present and no read yet, or disconnected: Available. Google Workspace, Microsoft Entra ID, Okta and GitHub are Unavailable ("Planned") because MAIAM cannot connect them, so they have no button. Corma's connect and detail screens are not in our screenshots, so this follows the docs and roadmap wording only.
  - *Superseded (audit, 2026-12-02):* the HD docs pack that landed during this session (`CormaResearch/Screenshots/HD/docs/DOCS-INDEX.md`, `corma-docs-hd-part05.zip`, `part06.zip`) has Corma's connector cards, its five status definitions and the "Credentials likely invalid" popover. Comparison and gaps are in `AUDIT-2026-12-02.md`, section 6.
- **Decisions.** No server change for the data: the page reads the existing Slack state. The token stays on the server in `MAIAM_SLACK_TOKEN`, and the page has no token field. Logic lives in one DOM-free module so unit tests can cover it. Slack OAuth install is not built; it needs an HTTPS redirect URL and an owner decision.
- **Files.** New: `public/connections.js`, `test/connections.test.js`. Changed: `public/app.js` (import, card and check rendering, error texts moved to the module), `public/index.html`, `public/styles.css`, `src/server.js` (one line to serve the new file), `scripts/workforce-demo.js` (three opt-in switches: `MAIAM_DEMO_SLACK_SCOPES`, `MAIAM_DEMO_NO_TOKEN`, `MAIAM_DEMO_AUTH_REJECTED`; without `users:read.email` the fixture also stops sending emails, as Slack does), `ui-test/click-through.spec.js` (4 tests, 2 layout probes, harness fix), `PLAN.md`, `LESSONS.md` and this log.
- **Verification.** `npm test`: 63 passed, 0 failed (53 existing plus 10 new). `npm run test:ui`: 12 of 12 passed, exit 0, after the harness fix (8 existing plus 4 new). `npm run check:encoding`: clean. The new tests use real clicks on the sample workspace and cover Connected, Available (after Disconnect), Unavailable cards with no buttons, Needs configuration with no token, Invalid credentials after a rejected sync with the last good read kept, a missing `users:read.email` with its fix, and keyboard focus moving to the panel from the card button. A deliberate break (treating "Slack did not report scopes" as a pass) made a unit test fail, then the fix was restored.
- **Failed attempts, plainly.** Three UI runs failed before the final clean run. The first run failed in 3 older tests with startup timeouts (page load and server start). I did not capture the cause, and my earlier test runs may still have been running then (not confirmed). The second and third runs failed the same test, "Sample workspace did not start". Only the third run's output was inspected: it showed `EADDRINUSE` on port 4392, held by a `workforce-demo.js` process that my own runs had left behind, so the harness gave up on a slow server without killing it. The second run's cause was not captured separately and is inferred to be the same. The harness now kills a server that fails to start. Slow starts themselves are not explained. Startup measured 0.5 to 2.4 seconds when I timed it, and this workstation stalled intermittently during the session.
- **Mistake.** While cleaning up I also stopped a sample server (PID 47240) that started before this session. It held only in-memory demo data. Recorded in `LESSONS.md`.
- **Not verified.** Live Slack: nothing here ran against a real workspace, so the checks have only been shown against the sample fixture and unit fixtures. In particular, whether real Slack returns the `x-oauth-scopes` header for a bot token on `users.list` is unconfirmed, and the checks handle its absence as "Could not confirm". No screenshot review of the visual design, no screen-reader pass, and no keyboard tab-order walk beyond the focus test. The Snyk scan could not run: the Snyk tool is not signed in on this machine. No independent review (this slice touches credentials guidance but no credentials, writes or exports).
- **Next.** The owner's live Slack test (steps in `NEXT-CHAT.md`), then decide token route versus Slack OAuth install.

## 2026-12-02 — Audit of the Connections slice and the codebase (read-only)

- **Scope.** Independent audit of the Connections slice, its self-assessment and the wider codebase: security, Slack connectivity, how the pieces fit together, code quality and match with Corma. No code changed.
- **Fresh evidence.** `npm test` 63 of 63 passed. `npm run test:ui` 12 of 12 passed (about 65 s). `npm run check:encoding` clean. `git status` inside `MAIAM/` showed the branch and the uncommitted tree described above.
- **Findings.** No critical findings. Six medium findings:
  - Body-less owner POSTs can be sent from another localhost port.
  - Connector state is not bound to the current token.
  - A disconnected workspace hides "Needs configuration".
  - The 1,000-account preview limit is not shown on Connections.
  - Corma card anatomy is incomplete.
  - The no-token state mapping does not match Corma's definitions.
- **Process.** One high item: a large uncommitted tree on a docs branch. Full list with locations and fixes in `AUDIT-2026-12-02.md`.
- **Docs.** Corrected two claims in the entry above. Updated `NEXT-CHAT.md` (with the build prompt), `LESSONS.md`, `PLAN.md` and `TEST-GUIDE.md`.
- **Next.** Owner decisions in `AUDIT-2026-12-02.md` section 9, then the fix slice in `NEXT-CHAT.md`.

## 2026-12-02 — A1: refuse writes that come from another page

- **Scope.** Audit finding A1 (medium, security). A page served from another local port shares this server's "site", so `SameSite=Strict` did not stop it from sending the owner's cookie on a body-less POST such as Disconnect or Sync.
- **Change.** `src/server.js`: every request that is not GET or HEAD is refused with 403 when it carries an `Origin` that is not this server's own origin, or a `Sec-Fetch-Site` other than `same-origin` or `none`. Requests with neither header (agents, curl, the Mollie webhook, tests) still work. `test/server.test.js`: one new test, plus a `headers` option on the test helper `call`.
- **Test first.** The new test failed before the fix: Disconnect sent with `Origin: http://127.0.0.1:1` returned 200. After the fix it covers seven foreign-origin variants (other local port, other host, `null`, same-site, cross-site, form body) against eight write routes, checks the refused calls changed nothing, and confirms reads, matching-origin writes and header-less writes still work.
- **Verification.** `npm test`: 64 of 64 passed. `npm run test:ui`: 12 of 12 passed. `npm run check:encoding`: clean.
- **Not verified.** A real cross-port browser page was not tried; the test simulates the headers a browser sends. No independent review yet; this touches write authorization, so review it with P0-D.
- **Next.** C1: the Connections audit fixes and P0-C.

## 2026-12-02 — C1: Connections audit fixes and P0-C (card and consent)

- **Scope.** Audit findings A2 (wording only), A3, A4, A5, A6, A7, A8, A9, A10, A11 (partly), A12, A13, plus plan item P0-C.
- **Decisions applied.** No token shows **Available** with the reason "No token on the server" (A6). The preview keeps its 1,000-account limit and Connections gains a seventh check (A4).
- **Logic (`public/connections.js`).**
  - A3: a failed reconnect on scope or workspace now shows Needs configuration, checked before the disconnected case.
  - A7: a missing scope or wrong workspace counts as "Slack accepts the token: Passed", because `auth.test` succeeds first.
  - A8: `SLACK_TOKEN_REQUIRED` has its own message (spaces or line breaks), is a Needs-configuration state, and fails the token check.
  - A9: every reason that applies is shown (`reasons[]`), not just the first.
  - A4: a seventh check, "Accounts within the preview limit (N of 1,000)". A unit test keeps the page limit equal to `MAX_SAVED_ACCOUNTS`, which is now exported from `src/workforce-preview.js`.
  - A2: fix texts end with "restart, then select Sync members", and a line above the checks says they describe the last read.
  - P0-C data: workspace subtitle, read and write chips, a failure flag, the button (**Retest** for Invalid credentials, **Review Slack checks** for Connected, **Connect Slack** otherwise) and `needsAttention`.
- **Screen (`public/app.js`, `index.html`, `styles.css`).** Card with subtitle, chips (a "⚠" read chip on failure), failure border, Reason block and Retest. A **What MAIAM does with Slack** panel with a permission list that shows Granted or Missing from the real read. A warning dot on the Connections nav item, refreshed at most every 15 s from any page. A12: the connector grid sits inside a labelled section with a hidden heading. A11: one `STALE_HOURS`, and `SLACK_SYNC_FAILED` reused.
- **Tests first.** `test/connections.test.js` was rewritten first and failed on the missing exports; 19 tests now pass. UI: 7 of 7 checks, no-token Available, consent badges, failure border and chips, Retest from the keyboard, nav dot on Overview, and a keyboard-only path to the setup panel (A13).
- **Verification.** `npm test`: 73 of 73 passed. `npm run test:ui`: 13 of 13 passed. `npm run check:encoding`: clean. Checked in the browser against the sample workspace in its rejected-token state (screenshot reviewed).
- **Test mistakes fixed along the way.** One UI test expected the workspace ID in the subtitle, but the subtitle shows the name. Another matched the Connections link by exact name, which now includes "A connection needs attention" while the dot shows; that is intended for screen readers.
- **Not done, on purpose.**
  - A2 full fix: the server does not store a hash of the token with each read, so the page cannot say "this result came from a previous token". Only the wording is fixed.
  - A11: `server.js` keeps its own 24-hour constant, and the members card still repeats the stale and email notes in its own words.
  - A5: no Manage or Disconnect buttons on the card.
  - A10: Retest is a re-sync, which Corma's public screenshots do not show (they show Reconnect).
- **Not verified.** A screen reader, the nav dot in a narrow window (the sidebar is hidden there), and visual comparison with Corma beyond the card. No independent review yet. Live Slack was verified later on 2026-12-03 (see next entry).
- **Next.** Your live Slack test (steps in `NEXT-CHAT.md`), then P0-A.

## 2026-12-03 — Live Slack pass, then P0-A offboarding board

- **Live Slack (Chapter 1 Part 4).** Owner workspace **Cwelo**: card **Connected**, **7 of 7** checks, real Slack returned scopes (including extras already on the app), members listed. Spare-user deactivate check deferred (no spare human account; optional later with Grok assisting clicks only).
- **P0-A outcome.** Offboarding tasks now carry three steps (remove → fresh Slack read → evidence) with Pending / Running / Done / Failed / Unverified / Verified. Overview and Identity preview show board counts **Upcoming / Ongoing / Needs attention / Verified**. **Retry step** and **I did this manually** call `POST /api/workforce/tasks/step`. **Verified** only after a fresh complete Slack read shows the account deactivated; manual completion never turns the board green. Evidence JSON includes `task.steps`, `task.board`, and step events.
- **Files.** New: `public/offboarding.js`, `test/offboarding.test.js`. Changed: `src/server.js` (step routes and evidence), `public/app.js`, `public/index.html`, `public/styles.css`, `test/server.test.js`, `ui-test/click-through.spec.js`, `PLAN.md`, this log.
- **Verification.** `npm test`: 81 of 81 passed. `npm run test:ui`: 13 of 13 passed. `npm run check:encoding`: clean.
- **Not verified.** Full Playwright keyboard path on **Retry step** with a failed live task (unit and HTTP cover retry/manual). Screen reader. Independent review.
- **Next.** Ask before commit. Then P0-B (unmatched queue).