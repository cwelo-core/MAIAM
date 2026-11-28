# MAIAM

**Runtime governance for AI agents.**

MAIAM gives every agent a first-class identity, enforces its authority before consequential tool actions execute, records evidence for every decision, and keeps model costs inside explicit budgets.

## Product in one line

> MAIAM lets teams run AI agents with identity, authority, evidence, and budget control.

MAIAM is **IAM for AI** first. It also uses AI to help teams understand access, explain risk, and suggest reviewed policies; it never treats model output or the UI as an enforcement boundary.

## Current milestone

The `feat/dashboard-shell` branch contains a runnable local control map with:

- Agent identity registration, declared tool scopes, and active/suspended lifecycle states.
- Backend policy decisions: `allow`, `block`, or `approval_required`.
- Approval bound to an exact action digest and expiry.
- A hash-linked, append-only-at-the-application-boundary audit ledger.
- Conservative usage/budget reservations and reconciled MAIAM estimates.
- A visual control map that traces owner → agent → tool → policy → evidence → cost.

The database, authentication, real OpenAI provider calls, and Mollie test checkout are intentionally not connected yet. See `ARCHITECTURE.md` and `ROADMAP.md` for the exact boundary.

## Run locally

Requires Node.js 20 or later.

```powershell
npm.cmd test
npm.cmd start
```

Open `http://localhost:3000`, select **Evaluate action**, then **Approve exact action**. The evidence ledger updates only after the backend validates the decision.

## Team workflow

1. Read `AGENTS.md` and claim a focused roadmap item before coding.
2. Branch from the current integration branch; keep UI, control-plane, and provider changes easy to review.
3. Add the smallest relevant automated test and run `npm.cmd test`.
4. Never commit secrets, provider keys, customer data, or Mollie live credentials.
5. Open a pull request with screenshots for visual changes and a concise risk/validation note.

## Key documents

- `ROADMAP.md` — ordered build plan and definitions of done.
- `ARCHITECTURE.md` — current system boundaries and data flow.
- `PRODUCT_REQUIREMENTS.md` — product scope and user outcomes.
- `COMPETITION_RULES.md` — demo constraints and safety boundaries.
- `COMPETITOR_RESEARCH.md` — verified market context versus hypotheses.
- `AGENTS.md` — engineering, design, and safety rules.
