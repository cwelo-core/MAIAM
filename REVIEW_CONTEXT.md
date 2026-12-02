# MAIAM independent review context

Review the standalone workforce IAM roadmap, the shared engineering guide, the local identity preview, and the first read-only Slack connector. The branch is `docs/workforce-iam-engineering` in `cwelo-core/MAIAM`.

## Where to start

| Read in this order | What it answers |
| --- | --- |
| [PLAN.md](PLAN.md) through “Next slice” | What we can demonstrate today and what to build next. The archive below that section records the hackathon plan. |
| [ROADMAP.md](ROADMAP.md) and [ARCHITECTURE.md](ARCHITECTURE.md) | The lifecycle from connection to evidence and the boundaries for storage, authorization, and provider actions. |
| [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md) | The shared build, check, and improvement loop and how Claude should conduct this review. |
| [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md) and the latest relevant [build-log entry](BUILD_LOG.md) | Why the slice exists, which sources support it, which paths changed, and how to reproduce the recorded checks. Compare this information with the scoped diff and untracked files. |
| [Identity preview](src/workforce-preview.js), [Slack reader](src/slack-reader.js), [server](src/server.js), [persistence](src/persistence.js), and their tests | The data contract, provider boundaries, recovery, and observable behavior of the first slices. |

The local `CormaResearch` collection sits beside the app checkout. Its index points to the screenshots, research, and G2 workflow findings. The project decisions needed for this review are summarized here and in the roadmap.

## Product direction and boundaries

- MAIAM is a standalone workforce access product. The first complete case is an observed vendor account linked to a person, one governed offboarding step, fresh verification, and a portable evidence export. There is no dependency on another product.
- Preserve the existing Node HTTP/MCP AI-agent runtime, policy, ledger, usage controls, and billing demo. Treat workforce identity links, provider state, roles, and actions as separate concerns. The existing owner session is for a local single-user demo.
- Corma research and competitor reviews motivate People, per-app evidence, and visible action states. A Torii reviewer reported duplicate people when spreadsheet data supplemented an integration. Other reviews described coverage or setup friction. These are useful test scenarios. The UI uses MAIAM’s own design and functional patterns from the research. [Torii reviews](https://www.g2.com/products/torii/reviews) · [Corma integration guide](https://support.corma.io/docs/connectors/general-information-about-integrations)

## Employee mapping case

The original case describes human consequences of inconsistent HR data. A manager may receive the wrong approval, a department may appear under several names, and an admin may need a spreadsheet to finish setup. The intended workflow is to suggest a field or value mapping with a reason, preview its impact, let a reviewer apply a version, and surface new exceptions as later syncs arrive. The first slice validates a supplied mapping and shows evidence for links and conflicts. Suggestions for mappings, per-field source precedence, an approval screen, and ongoing mapping health have yet to ship.

Use the roster's ID and the connection-scoped provider ID as record keys. Treat email and aliases as evidence for a proposed link. Because email can be reused or reassigned, an approved write needs a confirmed link and a fresh observation of the same provider account. Useful follow-up fixtures include a renamed person with a stable ID, an employee and a contractor sharing a historical alias, a stale manager relation, and a mapping change while an approval is pending.

## What runs today

| Component | Current behavior | Code |
| --- | --- | --- |
| Entry | The owner opens Identity preview, loads an example or supplies two JSON snapshots, and requests a preview. Connections can import the last complete Slack account snapshot. | [public/index.html](public/index.html) · [public/app.js](public/app.js) |
| API | `POST /api/workforce/preview` uses the existing owner gate and bounded JSON body reader. It returns validation errors for malformed inputs. | [src/server.js](src/server.js) |
| Rules | The caller supplies an explicit HR column map, date format, department vocabulary, and synthetic rows. The server scopes an app account by connection and ID, suggests a unique exact email or alias, and reports missing or ambiguous matches and source conflicts. | [src/workforce-preview.js](src/workforce-preview.js) |
| Connection | An explicit owner request reads one Slack workspace using a server-side test token. A complete snapshot is stored locally, and a failed or concurrent sync cannot overwrite an earlier complete result. | [src/slack-reader.js](src/slack-reader.js) · [src/persistence.js](src/persistence.js) |
| Effects | Saved workforce identity links, manual offboarding tasks, readback and evidence export are implemented locally against fixtures. There are no vendor writes: MAIAM never changes Slack. Review these checks: every route is owner-only; a link or task is written only from a server-signed, expiring proposal bound to the exact Slack read and to an active member account; the write is refused with 409 if the read, link or task changed; a link is insert-only, one per connection account. | [Architecture](ARCHITECTURE.md) · [src/server.js](src/server.js) · [src/persistence.js](src/persistence.js) |

The onboarding example makes one link suggestion and leaves three accounts needing review. A unique alias with a department discrepancy retains the candidate and alias evidence for the reviewer. HR and app departments remain separate observations. Confirmed links exist today. A task moves `awaiting_removal`, then `awaiting_verification` once the owner attests removal, then `provider_verified` or `still_active` after a readback from a Slack read that began after the task opened. An unavailable readback never changes the outcome. Reviewers should check each transition and that the evidence export reads only stored records. Known gaps: a link confirmed against the wrong roster person cannot yet be corrected in the product, and mapping history, vendor writes and crash recovery are later milestones.

## Validation already completed

- Node 22.15.1. `node --test --test-name-pattern="workforce mapping" test/server.test.js` passed. The new test checks rejected unauthenticated and agent calls, scoped account IDs, typed mapping and dates, a manager conflict, and email collision handling. It also confirms preview does not append an audit event.
- The full `npm test` suite covers the existing agent runtime and the Slack fixture, including failure, concurrency, and restart.
- Local browser smokes checked owner entry, the example, invalid JSON recovery, and a fixture-backed Slack sync through to the identity preview. The browser ran against synthetic data on loopback. No live vendor credentials or paid model calls were used by these tests.
- Authorization and plan limits of a real Slack app, browser accessibility beyond the smoke, production auth and tenant isolation, verified removals, and crash recovery remain planned or unverified.

## Decisions to challenge

1. **Workflow order:** Is preview → scoped Slack read → confirmed link → manual and verified removal → one approved write the smallest credible cut? Identify any prerequisite that should move earlier.
2. **Identity and interpretation:** Can an alias collision, reused email, missing manager, mapping change, or source normalization cause an unjustified suggestion or later write? Identify the evidence or regression test that should enforce the boundary.
3. **Connection and action semantics:** Do the rules keep incomplete reads, stale capability, owner attestation, acknowledgement, fresh verification, and connector retirement distinguishable? A plan to disconnect the integration should not imply downstream accounts are disabled.
4. **Engineering loop:** Does [AGENTS.md](AGENTS.md) turn meaningful failures into durable tests and keep rule changes reviewable? Identify contradictions with [CLAUDE.md](CLAUDE.md), [PLAN.md](PLAN.md), and [ROADMAP.md](ROADMAP.md).
5. **Claims:** Flag any sentence that describes a planned capability as already verified. Raise implementation issues supported by a specific code path or acceptance gate.

Respond with up to four consequential findings, highest impact first. For each name the evidence, likely impact, and smallest fix or verification. Separate actual defects from questions requiring a provider run. State exactly what you read or tested. Keep the review read-only and avoid suggesting live writes or use of real customer data.

## Independent review

The 30 November 2026 Claude review is in `MAIAM-INDEPENDENT-REVIEW-2026-11-30.md`, alongside the repository folder. It reports 38 passing tests, an independent fixture-backed HTTP and SQLite run, and reproduced issues in account classification, leaver inputs and snapshot handling. Live Slack and browser behavior were outside that review's tests.

The four follow-up comments covered response ordering in Connections, invalidating outdated identity previews, unlocking sync after a failed observation load, and preserving evidence while routing department conflicts to review. [PLAN.md](PLAN.md) tracks the broader product findings. [ROADMAP.md](ROADMAP.md) puts manual verification and pilot safeguards ahead of automated writes.
