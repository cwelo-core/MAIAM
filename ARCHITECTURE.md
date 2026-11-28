# MAIAM Architecture

## Current control path

```text
Control map UI
  -> Node HTTP server
    -> Agent registry
    -> Policy engine
    -> Approval record
    -> Audit ledger
    -> Usage/budget accounting
```

The UI asks the server to evaluate an action. The server verifies the agent identity and declared tool, evaluates policy, stores the pending action, and appends an evidence event. A later approval references the server-held decision and exact action rather than trusting altered browser input.

## Core modules

| Module | Responsibility |
| --- | --- |
| `src/agent-registry.js` | Agent identity, accountable owner, lifecycle state, and declared tool scope. |
| `src/policy-engine.js` | Canonical action digest, default-deny policy resolution, approval binding, and execution gate. |
| `src/audit-ledger.js` | Ordered, hash-linked event chain with payload digests and verification. |
| `src/usage-budget.js` | Versioned rate cards, pre-dispatch reservations, limit checks, and provider-usage reconciliation. |
| `src/server.js` | Local HTTP routes and the demo control-plane composition. |

## Current limitations

- All runtime state is in memory and disappears on restart.
- The demo has no user authentication, workspace isolation, or database.
- OpenAI usage is represented by a tested domain model; no provider API call is made yet.
- The Mollie payment/entitlement flow is not implemented.
- The audit ledger is tamper-evident within the running application, not independently durable or externally anchored.

## Required production boundaries

1. Authenticate users and authorize workspace roles server-side.
2. Persist agents, decisions, approvals, budget reservations, and ledger events in transactional storage.
3. Enforce workspace and agent isolation in every database query and provider call.
4. Store provider credentials in a secret manager; never return them to browser code.
5. Verify Mollie webhook authenticity and provider payment status before granting any entitlement.
