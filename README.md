# MAIAM · IAM for AI

<p align="center">
  <img src="public/assets/maiam-sentinel.png" width="180" alt="MAIAM black cat sentinel mascot" />
</p>

<p align="center"><strong>Control what AI agents can do.</strong></p>

MAIAM is a runtime authority layer for AI agents. An agent identifies itself with a MAIAM key, asks to perform an action, and MAIAM decides on the server whether that action may run, needs owner approval, or must stop.

<p align="center">
  <a href="docs/MAIAM-IAM-for-AI-Pitch-Deck.pptx">Pitch deck</a> ·
  <a href="DEMO_SCRIPT.md">Demo script</a> ·
  <a href="ARCHITECTURE.md">Architecture</a> ·
  <a href="ROADMAP.md">Roadmap</a>
</p>

## The product in one minute

1. **Identity** — each agent receives a MAIAM key. MAIAM stores a hash, not the plaintext key.
2. **Authority** — the server evaluates tool access and versioned policy. The browser and request body cannot grant access.
3. **Human control** — sensitive actions wait for the owner. An approval is bound to the exact action, expires after five minutes, and works once.
4. **Spend control** — MAIAM reserves a worst-case model cost before dispatch, then keeps provider-reported usage separate from MAIAM estimates.
5. **Evidence** — every material step is added to a hash-linked audit ledger.

## Demo status

**Ready to demonstrate locally.** The core enforcement path, agent keys, exact-action approvals, policy-as-data, budget controls, audit ledger, persistence, MCP gateway, OpenAI adapter, and second-provider adapter are implemented. The CRM, email, and refund adapters are deliberately simulated and labelled in the product.

For the simple product story and slide-by-slide speaking notes, see [the presentation guide](docs/PRESENTATION.md).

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
| `OPENAI_API_KEY` | Real OpenAI Responses API calls. Without it, a simulator runs and the UI labels it as one. |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` | Optional second-provider Messages API. Both are required for a real call; otherwise MAIAM uses a labelled simulator. |
| `MAIAM_DEFAULT_MODEL_PROVIDER` | Server-owned default (`openai` or `anthropic`) for newly registered agents. Provider and model in an action request are ignored. |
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

- **Real:** identity keys (stored hashed), the policy engine, approval binding (SHA-256 action digest, single use, 5-minute expiry), budget reservation and reconciliation, sub-agent delegation with no privilege escalation, the cascading kill switch, the hash-linked ledger, both model-provider adapters, and Mollie test-mode verification.
- **Simulated and labelled:** the email/CRM/refund tool adapters, and a model call when the selected provider has no configured API key.
- **Not built yet:** real SSO (a local owner session stands in). See [PLAN.md](PLAN.md).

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

1. Read `AGENTS.md` and claim a focused roadmap item before coding.
2. Branch from `feat/mvp` (the integration branch until it merges to `main`).
3. Add the smallest relevant automated test and run `npm test`.
4. Never commit secrets, provider keys, customer data, or Mollie live credentials.
5. Open a pull request with screenshots for visual changes and a short risk/validation note.

## Key documents

- `ROADMAP.md`: milestones and definitions of done.
- `PLAN.md`: audit record and current status.
- `ARCHITECTURE.md`: system boundaries and data flow.
- `PRODUCT_REQUIREMENTS.md`, `COMPETITION_RULES.md`, `COMPETITOR_RESEARCH.md`: scope, demo rules, market.
- `AGENTS.md`: engineering, design, and safety rules, plus the handoff map for coding agents.
