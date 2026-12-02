# MAIAM Architecture

## Current agent control path

```text
Agent HTTP or MCP request
  -> Node HTTP server
    -> Agent registry
    -> Policy engine
    -> Approval record
    -> Audit ledger
    -> Usage/budget accounting
```

The server verifies agent identity and declared tool, evaluates policy, stores the decision, and appends an evidence event. The local owner dashboard displays the resulting state and can approve an exact server-held action. The execute gate checks the action and approval before dispatch.

## Core modules

| Module | Responsibility |
| --- | --- |
| `src/agent-registry.js` | Agent identity, accountable owner, lifecycle state, and declared tool scope. |
| `src/policy-engine.js` | Canonical action digest, default-deny policy resolution, approval binding, and execution gate. |
| `src/audit-ledger.js` | Ordered, hash-linked event chain with payload digests and verification. |
| `src/usage-budget.js` | Versioned rate cards, pre-dispatch reservations, limit checks, and provider-usage reconciliation. |
| `src/server.js` | Local HTTP routes and the demo control-plane composition. |
| `src/persistence.js` | Local SQLite state for agents, hashed agent keys, decisions, policy, audit events, and budgets. |

## Current limitations

- A single local owner signs in with a token link printed at startup. The runtime stores core state in SQLite. Its existing policy, budget, and evidence boundary belongs to the local runtime instance. Multi-user workspace isolation is planned.
- OpenAI Responses API adapter exists (`src/llm.js`); without `OPENAI_API_KEY` a labelled simulator runs.
- Mollie test-mode checkout exists (`src/mollie.js`); entitlement is granted only after a server-side status fetch. Webhooks need a public tunnel URL.
- The ledger is persisted and hash-linked. Its verification covers the retained event chain within the application. It has no externally anchored evidence of the expected head.

## Planned workforce data path

The owner-only preview transforms two supplied snapshots and returns suggested links and review issues. It does not persist links. The Connections screen can invoke a local, read-only Slack member adapter using a server-side test token. A complete, workspace-scoped observation persists in SQLite. Failed reads retain the previous snapshot and mark it stale. The connector has fixture tests and awaits verification in an authorized Slack workspace. OAuth installation and workforce tenancy remain planned.

```text
HR import and SaaS read → scoped observations → person and account link
  → reviewed leaver case → owner task or approved action → fresh provider read
  → evidence export with unresolved exceptions
```

Add workspace-scoped workforce records for the source connection, person, external account, link, access observation, case, and case step. Keep raw provider evidence and resolved identity facts distinguishable. Use the vendor account ID within its provider instance for action binding. Existing digest and audit conventions can inform the new workflow. The agent key, demo owner token, and singleton runtime state do not supply workforce roles or tenancy.

An initial deployment can use one isolated synthetic workspace. Before handling real customer information, establish server-authenticated roles, workspace isolation, scoped credential storage, and export authorization. Keep provider writes disabled until a specific sandbox operation passes review. The provider adapter observes and attempts a permitted operation. The server owns the authority decision and verifies the outcome independently of job or ticket status.

## Required production boundaries

1. Authenticate users and authorize workspace roles server-side.
2. Scope transactional records and exports to their authorized workspace and document recovery procedures.
3. Enforce workspace and agent isolation in every database query and provider call.
4. Store provider credentials in a secret manager; never return them to browser code.
5. Verify Mollie webhook authenticity and provider payment status before granting any entitlement.
