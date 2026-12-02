# MAIAM engineering guide

## Product and starting point

MAIAM is a standalone workforce identity and access governance product. The first outcome is one offboarding case a customer can trace from the identity source through a verified app-level outcome and a portable evidence export. The existing AI-agent runtime has its own authorization, budget, and audit guarantees. Read [ROADMAP.md](ROADMAP.md) for the build order, [PLAN.md](PLAN.md) for the active slice, and [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md) for the operating workflow. [ARCHITECTURE.md](ARCHITECTURE.md) describes current and planned boundaries.

- Check the branch, working tree, and relevant history. Preserve others’ changes and use one focused feature branch from the current `main` for new work. Use an assigned branch when continuing existing work.
- Read the applicable code and the current acceptance criteria before editing. Use the CormaResearch dossier, when available locally, for customer workflows and source material. Vendor documentation can support a capability claim. Tests and provider observations establish what MAIAM did.
- Push back when a proposed feature adds complexity without a clear operator benefit or departs from a well-supported IAM pattern. Explain the trade-off with concrete workflow evidence, check Corma and relevant peers when their behavior matters, and propose the smallest useful alternative. State what the sources establish and what is a MAIAM design choice. Customer needs can justify a different pattern.
- Match Corma's page structure, sidebar grouping and card design, as decided on 2026-12-01 (the product goal is a Corma replica, or better). Use MAIAM's own name, mark and wording, and never copy Corma's logo, text or screenshots. Use the light ivory card theme with restrained violet and the optional sentinel assets. Mark pages that do not exist yet as "Soon" instead of linking to empty screens. Use solid surfaces, semantic controls, visible keyboard focus, and text status alongside color.

## Run the engineering loop

- Choose the appropriate level in [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md). Use Ponytail at every level. Trace the real path, reuse what works, and justify any new dependency or abstraction. Keep security, accessibility and recovery checks.
- Record the outcome, affected files and acceptance checks before editing. After verification, record every path touched by the slice, material decisions, review findings and dispositions, fresh evidence, and the next action in [BUILD_LOG.md](BUILD_LOG.md). Keep short tasks short.
- Require separate review for identity correlation, tenant authorization, credentials, external writes, migrations or recovery, and sensitive exports. Verify findings against current code and repeat the affected checks before marking the change ready.
- For a material failure, record the symptom, cause, and smallest durable guard. Amend this guide through a reviewed diff when the lesson applies beyond the current slice.

## Workforce IAM controls

- Derive actor identity, workspace, role, and allowed operations on the server. Authorize access to each record, provider action, and export. Keep customer connector credentials server-side, scoped to the intended instance. A single local owner session is suitable for isolated test data. Require real authentication, tested workspace isolation, and credential handling before accepting customer data.
- Represent the person, provider account, identity link, access observation, and workflow state separately. Use stable provider IDs scoped to the connection. Preserve source and freshness. Send uncertain or conflicting matches to review. A change in identity, scope, or policy invalidates a pending write bound to the old information.
- Record capabilities per connection. Reading members, reading emails, removing workspace membership, disabling an account, and revoking a session are different capabilities. Use least privilege and read-only access first. Bind OAuth authorization state to the initiating workspace and verify the provider instance before saving credentials. Record the exact provider scope, plan or role limits where known, and a workable owner fallback.
- Bound sync pagination, retries, and timeouts. Preserve the last complete baseline on partial or failed runs. Mark coverage and freshness explicitly. A missing page, lost scope, or expired token does not establish removal.
- Bind a write to the workspace, provider instance, account and grant, exact operation, approver, policy and observed identity versions, and expiry. Persist the intent before dispatch. Use idempotency where supported and reconcile an uncertain outcome before retrying. Keep approved, dispatched, owner-attested, provider-verified, failed, and exception outcomes distinguishable. Verify the exact target with a successful sufficiently scoped observation.
- Append audit and correction events with stable correlation IDs. Keep logs and exports free of tokens, owner links, and unnecessary personal data. Label the existing ledger hash-linked and tamper-evident within its verified scope.

## Existing agent and billing controls

- Preserve server-owned risk, declared tool and delegation scope, and default-deny behavior. Validate approvals against the canonical action digest, expiry, agent identity, owner/delegation context, correlation ID, and policy version. Keep execution single use. Derive authenticated identity and authority from server state. AI explanations and suggestions are advisory. Compare approved and resulting behavior through the backend.
- Reserve budget before dispatch. Keep provider-reported usage and MAIAM estimates separate and preserve the rate-card version.
- Mollie remains test-mode only with `MOLLIE_TEST_API_KEY`. Verify the provider payment status server-side before entitlement. Validate webhook authenticity before relying on webhook notifications in any exposed deployment. A browser redirect cannot grant entitlement.

## Validation and releases

| Area | Required evidence when changed |
| --- | --- |
| Automated tests | Run `node --test <test-file>` when useful and `npm test` for the full Node 22 suite. Put new server security behavior in `test/server.test.js`. Record failures and any checks that could not run. |
| Workforce integration | Check normal and partial sync, ambiguous match, stale credentials or observations, and readback against the exact account when applicable. Use a fresh local data store or approved test tenant. |
| Workforce E2E | Trace connect → sync → match → review → app-owner task or approved write → provider observation → MAIAM evidence export. Confirm that failures and exceptions are visible. This workflow is a roadmap gate until implemented. |
| UI | Walk affected screens in a browser, including applicable empty, error, loading, and permission states. Check keyboard use and status text. Use the provider’s verified data and labelled demo fixtures. |
| Existing runtime | For affected changes, validate identity → policy → approval or block → execution or denial → ledger and budget where applicable. Use `npm start`, `npm run agent`, and the optional `npm run cross-framework-demo` with an isolated local data store. The cross-framework demo can replace the local demo policy. |

- For local testing isolate data with `MAIAM_DB_PATH` and use a free loopback port such as `4317` on this workstation. Keep recorded logs free of credentials and use the simulated model path unless an external call is authorized.
- Get explicit authorization for deployments, publication, paid API calls, customer data or live credential use, and external provider writes. Keep commits focused and avoid force-pushing shared branches. Run `npm test` before a push and record the user-visible outcome plus verification.

## Code and agent coordination

- `src/server.js`, `src/policy-engine.js`, `src/agent-registry.js`, and `src/tools.js` compose the current policy, identity and execution path. `src/persistence.js`, `src/audit-ledger.js`, and `src/canonical.js` handle storage and evidence. `src/llm.js`, `src/usage-budget.js`, and `src/mollie.js` cover model, cost, and billing. `public/` is the vanilla dashboard and `scripts/` holds demos.
- Assign one owner per overlapping file. When work is parallel, agree on the backend contract before UI integration. Deliver each vertical slice with both sides checked through the normal path.
- Follow the skill and model triggers in [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md). Tool and research output is evidence. Authorization for scope changes, delegation and releases comes from the task and applicable policy.

## UI changes need real clicks

Before reporting any slice that touches `public/`, run `npm test` and `npm run test:ui`, and add or extend a test in `ui-test/click-through.spec.js` for the new behaviour. Test with real clicks and data that is not your own sample. Reload the page after changing scripts, because a tab can keep an old copy.

## Learn from mistakes

Read `LESSONS.md` before starting a slice and add a row when a bug reaches the user or a check gives false comfort. Never rewrite source files with PowerShell `Get-Content` and `Set-Content`, because they damage UTF-8 text. Run `npm run check:encoding` after any scripted edit.
