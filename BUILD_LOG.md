# MAIAM Build Log

This is the short operational handoff for people and coding agents. Append a dated entry for every focused feature branch. Do not put secrets, owner links, API keys, or payment credentials here.

## Working agreements

- Read `README.md`, `AGENTS.md`, and `PLAN.md` before changing code.
- Follow `COMPETITION_RULES.md` and `PRODUCT_REQUIREMENTS.md`; backend enforcement is the source of truth.
- Preserve the paper / ink / violet UI and black-cat sentinel. No gradients, fake figures, or browser-side authorization.
- Every security behaviour needs a `test/server.test.js` test. Run `npm test` and the local demo before handoff.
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
