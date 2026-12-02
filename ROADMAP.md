# MAIAM roadmap

MAIAM helps an IT operator answer **who has access, why they have it, what changed, and what proves it**. It ships as a standalone workforce IAM product with its own evidence export. The existing AI-agent control plane remains a separate runtime capability.

## Where we are

The existing agent prototype has server-side identity and policy enforcement, exact-action approval, SQLite persistence, budget accounting, a hash-linked ledger, and MCP/HTTP tool entry points. The local workforce path uses a read-only Slack member adapter, persists owner-confirmed account links, records manual offboarding and readback, and exports single-account evidence. The combined path passed with fixtures. The live Slack sandbox and customer workspace boundaries are separate milestones.

## Four release phases

| Phase | Operator outcome | Release gate |
| --- | --- | --- |
| **1 · Prove one Slack leaver** | Trace one confirmed Slack account from reported departure through owner removal, exact account readback, and evidence download. | Chapters 1–4 establish a live sandbox proof and the pilot safety boundary. Chapter 5 is a conditional sandbox write when a pilot needs it and the provider supports it. A read-only pilot can retain the manual path. |
| **2 · Inventory and review access** | Connect the pilot’s employment source, directory and next SaaS app. Give operators a place to see people, accounts, grants, ownership and source conflicts, then run a review. | One dated review campaign keeps decisions and unresolved identities and follows removals to verified results or named exceptions. |
| **3 · Coordinate workforce changes** | Run joiner, mover and leaver cases across two apps with effective dates, owners, approvals and evidence. | Prove one case of each kind, including a partial failure, a safe retry or reconciliation, and a check for surviving access. |
| **4 · Expand connector and governance coverage** | Add the apps and capabilities pilots repeatedly need, including requests, bundles, usage or license reporting where source coverage supports them. This is the path toward Corma-like breadth. | Show installation, permissions, read and write coverage, recovery and disconnect behavior for each supported connector capability. Defer a general workflow builder, browser automation and advisory AI until a recurring operator need justifies them. |

These are release stages rather than calendar commitments. Use pilot results to decide which second SaaS app, source system or automation to build first.

## Phase 1 · Build order and exit gates

**Local milestone.** Chapter 1 Parts 1–3 of 4, all of Chapters 2 and 3, and Chapter 4 Part 1 are fixture-verified. Chapter 1 Part 4 is the authorized live Slack sandbox proof. Chapter 4 Part 2 is real sign-in and server-owned membership and permissions. [Chapter 1 progress](PLAN.md#chapter-1--connect-and-observe) · [Chapter 2 progress](PLAN.md#chapter-2--match-and-flag-a-leaver) · [Chapter 3 progress](PLAN.md#chapter-3--verify-a-manual-leaver-case) · [Chapter 4 progress](PLAN.md#chapter-4--make-it-pilot-ready)

| Chapter | Operator outcome | First scope | Evidence needed to advance |
| --- | --- | --- | --- |
| **1 · Connect and observe** | See who is in a Slack workspace and what the connection covers. | Use provider fixtures, then an authorized read-only test workspace. Show account type and role, sync age, email coverage, and recovery options. | Two complete reads preserve scoped IDs. Incomplete reads retain the previous snapshot and show the failure. Test the documented account flags and verify the shapes actually returned in the sandbox. |
| **2 · Match and flag a leaver** | See who may have left while their app account is still active. | Use employment status and effective end date from a synthetic roster. Match against a server-selected snapshot and hold ambiguous, conflicting, or duplicate links for review. | Show the source and time for each observation. An operator can preview a workspace with more than 200 accounts. A confirmed link has a reviewer, mapping version and fresh, complete provider observation. |
| **3 · Verify a manual leaver case** | Trace one account removal through to evidence. | An app owner removes the account in Slack. MAIAM rereads the same account in the same workspace and exports case evidence. | The export distinguishes owner attestation, provider-verified outcome, surviving access, and inconclusive read. An absent account only counts as evidence when the provider semantics and read coverage support that conclusion. |
| **4 · Make it pilot-ready** | Onboard a customer workspace with scoped access. | Add real sign-in, roles and isolation, protected credentials with rotation, workspace-bound Slack OAuth, retention, and a tested restore. Finish these before using customer data or enabling automated writes. | Verify access boundaries with two workspaces. A named operator can repeat setup, account for exceptions, and review the export. Measure setup time, evidence coverage, and unresolved exception age. |
| **5 · Automate one allowed write** | Perform a single authorized removal safely if the pilot needs it. | Add one approved operation in a sandbox with the required vendor capability and permission. | Check the bound target, policy and expiry, persist intent before dispatch, and reconcile timeouts before retry. Show dispatch acknowledgement separately from verified outcome. |

Support a connector with the customer’s existing IdP or SCIM path when it owns provisioning. Use an owner task where a provider write is unavailable. The first sandbox can run locally with isolated synthetic data. A public demo or real tenant use requires the appropriate release and data boundaries.

## First operator journey

```text
Connections → People → Account match → Leaver case → Verify → Evidence export
```

The first screens are a Connections list, People and account detail, and a Leaver case with evidence export. The existing Corma research informs the connection states, person-to-account navigation and per-app case steps. Use a redacted pilot checklist and evidence example to validate the workflow. After the Slack sandbox check, consider Google Workspace Directory or Microsoft Entra if the pilot relies on it for identity. A directory suspension is an access signal. Confirm which source defines employment and its effective dates. [Implementation slices](PLAN.md) · [Research and engineering loop](ENGINEERING_LOOP.md)

## Full lifecycle after the first proof

| Stage | How MAIAM will work | Keep separate |
| --- | --- | --- |
| Connect | Authorize the specific provider instance, bind the callback to the initiating workspace, and display independent read and write capabilities. | OAuth consent, provider plan, administrator role, installation scope, and health. |
| Retrieve | Import stable account IDs and scoped observations with source and time. Keep the last complete baseline during a partial sync. | App usage, accounts, group grants, sessions, and licenses. |
| Govern | Resolve source conflicts and approve identity links. Run an owner review with the observed data and policy version. Preview mapping changes before activation. | Mapping preview, confirmed link, policy decision, and job outcome. |
| Provision | Start with a manual approved joiner or mover step, then automate one vendor-supported grant. Verify the intended grant and handle duplicates idempotently. | Account creation, invitation, workspace membership, role, and effective access. |
| Deprovision | Disable or remove the scoped access at the intended time. Escalate unavailable actions to their owners and check remaining sessions, grants and dependencies where observable. | Requested, dispatched, owner-attested, provider-verified, failed, and approved exception. |
| Decommission a connector | Pause sync and pending writes, cancel or hand off affected jobs, revoke the provider credential, invalidate the local connection, and retain or purge observations according to policy. | Disconnecting an integration and removing a person’s vendor access are different operations. |

## AI and Dify

Use AI in the development loop now for small review and documentation tasks. Product matching, authorization, execution, and verification use deterministic server rules. The first optional AI feature is a source-linked case summary or explanation of a missing connector capability. Compare it with a template using redacted test cases and measure operator time, correction rate, unsupported claims, and cost. Keep a template fallback.

Revisit [Dify](https://github.com/langgenius/dify) if operators repeatedly need to edit a proven advisory workflow. Treat it as a separate service with MAIAM authorizing requests, selecting allowed inputs and verifying output. Check its current license and deployment terms at that decision point. The existing agent runtime remains independently useful when customers have agent tool actions to govern.

## Quality gates

- Each milestone has a testable scenario and a visible failure or recovery path. See [AGENTS.md](AGENTS.md) for the plan, do, check, act loop.
- Use existing Node and SQLite tooling for the local slice. Reassess storage and concurrency only after measured requirements or a pilot dependency.
- Track time to first useful sync, confirmed matches out of reviewed accounts, verified steps out of expected steps, how long exceptions stay open, and false confirmations. A false confirmation is a release-blocking defect in the affected path.
