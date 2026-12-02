# MAIAM

**MAIAM is a standalone workforce identity and access governance product.** The first working slices are an identity preview and a local, read-only Slack member connector. The [roadmap](ROADMAP.md) takes them through governed lifecycle actions, verification, and evidence export.

## Try the identity preview

Start MAIAM with `npm start`, open the local owner sign-in link, enter the dashboard, and select **Identity preview → Load example → Preview mapping**. Use synthetic or test data. The preview performs no provider calls or writes, saves no records, and does not approve account links.

When a preview uses a fresh saved Slack read, the local owner can separately select **Confirm link** for a unique match to an active regular member. This saves the account, person and decision evidence in SQLite. Pasted accounts, ambiguous matches, guests, privileged and unknown roles stay outside this confirmation flow. The sample workspace stores decisions in memory for the life of the demo process.

For a confirmed active account with a departure signal, select **Create offboarding task**. The task appears on Identity preview, assigned to the local workspace owner and marked **Awaiting removal**. After manual removal, sync the same workspace in Connections and select **Check Slack read** on the task. A complete fresh observation of that exact account can establish deactivation. An unavailable or inconclusive observation leaves verification pending. **Record owner confirmation** keeps the operator's report separate from Slack evidence. See the [combined test guide](TEST-GUIDE.md).

Select **Download evidence** on a task to export one JSON report. It includes the recorded decision, task history, owner confirmation, latest observed outcome and any unresolved reason. Open **Evidence reference** beside the person to match the report's `identityDecision.linkRef` to the person in the owner view. The file omits names, emails and raw roster or provider data. The report describes the account at the recorded observation time.

The editor accepts one JSON object with `people` from an HR roster and `accounts` from apps. Each person needs a stable `id`. Accounts use `connection` and `id` as their scoped identifier and may have an `email` and `department`. Optional `hrFields` maps supported roster fields to the source’s column names, such as `{ "department": "dept" }`. The format sets a date convention (`iso`, `dmy`, or `mdy`) and can map department spellings to approved labels. The example shows alternate email, split names, manager by email, an HR/app department conflict, and an ambiguous account.

## Open the sample workspace

Run `npm run demo` and open [Connections](http://127.0.0.1:4324/#connections). The separate loopback demo opens with its own session and an in-memory Slack sample. Select **Sync members** to refresh the sample. The demo simulates integrations and discards its data when it stops. The regular `npm start` workspace uses its owner sign-in link.

## Slack test connection

The local Connections screen can read members from one Slack workspace using a server-side test token in `MAIAM_SLACK_TOKEN`. It calls Slack when the owner selects **Sync members**, and also on a timer if `MAIAM_SLACK_SYNC_MINUTES` is set (off by default, at least 5). The timer only refreshes a workspace the owner already connected by hand. The token needs `users:read`, and `users:read.email` is needed to see member emails. An admin may need to approve the app and its scopes. Configure the token on the server, keep it out of source control and browser input, and use an authorized test workspace. [Slack member list](https://docs.slack.dev/reference/methods/users.list/) · [Slack email scope](https://docs.slack.dev/reference/scopes/users.read.email/)

The screen shows the workspace, age of the last complete read, number of accounts with email, account status, account type and workspace role. Snapshots that are at least 24 hours old prompt the operator to refresh. Older records with insufficient provider data show **Unknown** for type or role. The latest complete snapshot is kept in local SQLite and restored after restart. A failed or incomplete sync retains the prior snapshot, shows recovery guidance and pauses preview selection until a successful retry. Select **Use accounts in identity preview** on Connections, then supply a roster or load the example. The preview uses the exact saved Slack read and shows its workspace and timestamp. Other supplied accounts can be previewed alongside it and keep their own source labels. Bots, deactivated accounts and duplicate active matches remain in review. The preview supports up to 1,000 accounts from one Slack read, plus up to 200 supplied accounts.

**Disconnect workspace** archives the last complete read in local storage and pauses MAIAM’s Slack sync. To reconnect, enter the intended workspace ID. Update the server’s test token first if switching workspaces. The sample workspace ID is `TDEMO`.

This connection is a local prototype. It has been exercised with provider fixtures, including pagination and failure recovery. A real Slack workspace, OAuth installation, token rotation, multi-user authentication, and customer isolation have yet to be verified or implemented.

### Optional local workforce store

For synthetic data, set `MAIAM_WORKFORCE_WORKSPACE_ID` and `MAIAM_WORKFORCE_DB_PATH` together when starting the regular local server. Use a short lowercase workspace ID and a new database file. The server binds that file to the workspace ID and refuses to open it under a different ID. The legacy database remains in place. Run one local server per test workspace, with a different local port and a different database file for each.

The configured workspace uses a separate owner cookie and its own workforce database. It uses the existing local owner sign-in link. Real session membership and role authorization are the next pilot milestone. The sample launch with `npm.cmd run demo` is still the easiest way to try the entire Slack case using fixtures.

## Existing AI-agent runtime

The current application demonstrates agent identity, backend policy, approvals, evidence, and spend controls. The instructions below run that application.

```
 AI agent (holds only a MAIAM key)
      │  "send this email"
      ▼
 MAIAM ─ 1 who are you?      key → agent identity (never trusts the request body)
       ─ 2 allowed?          server-owned risk: low = allow · high = owner approves · critical = block
       ─ 3 affordable?       reserve worst-case cost BEFORE the model call, settle to real usage after
       ─ 4 write it down     hash-linked, verifiable, exportable ledger
      ▼
 Tool (CRM · OpenAI · email)      blocked actions never run, and are still logged
```

## Run it (Node 22+, no dependencies)

```bash
npm start                 # prints an owner sign-in link; open it (PORT=4317 npm start to change port)
npm run agent             # in a second terminal: the demo agent, press Enter per step
npm test                  # security and integration tests
```

If you changed the port, run the agent with `MAIAM_URL=http://localhost:4317 npm run agent`.

Optional `.env` (see `.env.example`, values never committed):

| Variable | Effect |
|---|---|
| `MAIAM_DB_PATH` | Optional local SQLite path. Defaults to the gitignored `.maiam/maiam.sqlite`. |
| `MAIAM_SLACK_TOKEN` | Optional server-side Slack test token for the read-only member connection. |
| `MAIAM_SLACK_SYNC_MINUTES` | Optional. Re-read the connected Slack workspace every N minutes (5 or more). Off when unset. |
| `OPENAI_API_KEY` | Real OpenAI Responses API calls. Without it, a simulator runs and the UI labels it as one. |
| `MOLLIE_TEST_API_KEY` | `test_…` only (live keys are refused). Enables the Pro upgrade checkout. |
| `MOLLIE_WEBHOOK_BASE_URL` | A public tunnel URL so Mollie can reach the webhook. |

## Demo / video script

| Step | Agent terminal | Dashboard |
|---|---|---|
| 1 | `crm.lookup` → **ALLOW** | Decision feed, ledger entry |
| 2 | `llm.generate` → **ALLOW** | Spend: held before dispatch, then provider tokens vs MAIAM estimate |
| 3 | `email.send` → **NEEDS APPROVAL**, agent waits | Card in "Waiting for you". Click **Approve exact request** |
| 3b | Swaps the recipient → **403** | `execution refused` in the ledger |
| 3c / 3d | Runs once ✓, replay → **403** | Outcome "Executed" |
| 4 | `payments.refund` → **BLOCK** (critical) | Red badge |
| 5 | `db.drop_table` → **BLOCK** (not declared) | Red badge |
| 6 | 900k-token call → **402**, nothing sent to the model | `budget blocked` |
| 7 | Sub-agent tries to grab `db.drop_table` → refused; "Lookup Kitten" spawned | New dashed sub-agent row |
| 8 | Sub-agent keeps working… | Click **Kill switch** on Support Cat → sub-agent **BLOCKED** |
| End | | Ledger "verified" → **Export JSON** |

## What is real vs simulated

- **Real:** identity keys (stored hashed), the policy engine, approval binding (SHA-256 action digest, single use, 5-minute expiry), budget reservation and reconciliation, sub-agent delegation with no privilege escalation, the cascading kill switch, the hash-linked ledger, the OpenAI Responses adapter, and Mollie test-mode verification.
- **Simulated and labelled:** the email/CRM/refund tool adapters, and the model when no OpenAI key is set.
- **Fixture-tested locally:** read-only Slack member import with a server-side test token and locally persisted complete snapshots; owner-confirmed identity links saved locally; manual offboarding tasks with a readback against a fresh Slack read; and an evidence export. These run against fixtures and sample data only. Real Slack setup is unverified and nothing here is customer-ready.
- **Planned:** Slack OAuth installation, a live Slack sandbox run, and real workspace authentication, roles and isolation. The existing owner session is for local use. See [ROADMAP.md](ROADMAP.md).

## Cross-framework authority demo

This is the sharpest hackathon proof: MAIAM, not either framework, applies the same company refund rule. Two small adapters are included without adding application dependencies:

- `examples/openai-agents-function-tool.mjs` is the execute-handler adapter for an OpenAI Agents SDK function tool.
- `examples/plain_python_refund_tool.py` is a standard-library Python tool adapter (usable from a custom agent or LangGraph-style tool).

Both call `POST /api/v1/actions`; only an explicit server `allow` can call `/execute`. If MAIAM is unavailable, returns malformed data, blocks, or still needs approval, the wrapper refuses to run. An approved action is fetched again and must be explicitly executable before it runs.

For the full local sequence, start MAIAM with an owner token you choose, open the printed owner link in the dashboard, then run the demo from a second terminal. It creates short-lived demo agents, keeps their keys only in process memory, replaces the local demo policy after the explicit confirmation flag, and pauses for the human approvals.

```powershell
$env:MAIAM_OWNER_TOKEN = "choose-a-local-demo-token"
npm.cmd start

# Second terminal, with the same owner token:
$env:MAIAM_OWNER_TOKEN = "choose-a-local-demo-token"
$env:MAIAM_DEMO_ALLOW_POLICY_REPLACE = "1"
npm.cmd run cross-framework-demo
```

It demonstrates EUR 60 executing from both adapters, EUR 250 waiting for owner approval in both, EUR 5,000 blocking in both, and a budget cap stopping a model request before provider dispatch. The audit ledger records the server-resolved `framework` for every agent event. Python 3 is needed for the Python half; no OpenAI model request or paid call is made.

## Team workflow

1. Read [AGENTS.md](AGENTS.md) and choose a focused item in [PLAN.md](PLAN.md).
2. Start new work from the current `main` on a focused branch.
3. Add the smallest relevant automated test and run `npm test`.
4. Never commit secrets, provider keys, customer data, or Mollie live credentials.
5. Open a pull request with screenshots for visual changes and a short risk/validation note.

## Key documents

- `ROADMAP.md`: milestones and definitions of done.
- `PLAN.md`: current implementation steps and the archived runtime execution record.
- `ARCHITECTURE.md`: system boundaries and data flow.
- `PRODUCT_REQUIREMENTS.md`, `COMPETITION_RULES.md`, `COMPETITOR_RESEARCH.md`: original hackathon scope, demo rules, and early market research.
- [AGENTS.md](AGENTS.md) defines engineering, design, and safety rules.
- [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md) covers skill selection, research, review and handoff. [BUILD_LOG.md](BUILD_LOG.md) records what changed and what was verified.
- `CLAUDE.md`: Claude Code entry point for the shared engineering rules.
- `REVIEW_CONTEXT.md`: scope, code pointers, and checks for independent review.
