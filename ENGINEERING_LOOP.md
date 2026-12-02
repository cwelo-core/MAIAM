# MAIAM engineering loop

Use [ROADMAP.md](ROADMAP.md) for milestone order, [PLAN.md](PLAN.md) for the next slice and its acceptance checks, and [AGENTS.md](AGENTS.md) for authorization and product invariants. [BUILD_LOG.md](BUILD_LOG.md) is the engineering record. An agent joining mid-slice reads the last relevant entry, then confirms the recorded baseline and file ownership against Git.

## Choose the level of work

| Level | Triggers | Work and ownership |
| --- | --- | --- |
| Small | One known-path bug, copy change, test, or doc correction | State the expected behavior and proof in a few lines. Use Ponytail, make the narrow change, run the applicable check, and log the result. |
| Feature | An operator flow, provider read, UI state, API contract, or storage change | Plan one end-to-end outcome in `PLAN.md`. Use Sol for implementation and integration. Get a focused review of the diff and run relevant failure checks, the full suite for code, and browser QA for affected flows. |
| High consequence | Identity confirmation, tenant boundaries, credentials, migrations or recovery, sensitive evidence, or provider writes | Specify scope, ownership, stale and partial states, recovery, and explicit release evidence before implementation. Ask for a separate review of the design and final changes. Use Astra for consequential trade-offs or a decision the implementer and reviewer cannot settle. Use Claude when requested for an independent model pass. |

Use a lightweight model such as Luna for bounded, read-only evidence extraction and log drafting. Give it the slice, file list, and observed outputs. The slice owner checks every claim against the diff and checks. Use Terra for hands-on browser and visual QA where it helps. Git, the test runner, and the browser provide the evidence. Choose one owner per overlapping file, and run independent work in parallel only when authorized and useful.

Pass the current checkpoint, relevant files, and acceptance test to a reviewer instead of replaying the whole chat. Use Sol for one active implementation slice and Astra for a consequential architecture decision. Sequence large model requests when nearing the token limit. Retry rate-limited work after the retry window, and keep the actual test evidence in the build log.

## Plan, implement, verify, review, improve

| Step | What the owner does | Skill and output |
| --- | --- | --- |
| **1. Scope and research** | Check the branch, baseline commit, staged and unstaged work, and untracked files. Trace the normal path and name one operator problem, the expected result, the scope of data or actions, and the first failure worth handling. Check the research map below for a decision the slice actually needs. | **Ponytail** on every slice. Use focused file search and Git first. Use **Graphify** for cross-module dependencies or ownership when an existing graph or a scoped build is worth the time. Verify graph edges in code. Record the evidence and open assumption in `PLAN.md` or the log entry. |
| **2. Plan** | Write the smallest testable path from start to finish. Name changed files and owners, inputs and outputs, acceptance checks, failure or rollback path, and the first thing that can stay deferred. For UI, specify the operator's next action in empty, loading, success, partial, error, and recovery states that apply. | **Superpowers writing-plans** for a multi-step slice. Use **gstack plan-eng-review** for integration boundaries and **plan-design-review** when changing navigation or a significant operator flow. Choose the review that answers the open question. |
| **3. Implement** | Reuse existing code and contracts. For regressions, reproduce the original symptom when practical and fix the shared cause. Keep provider behavior in the adapter and access decisions on the server. Build one route or action through the normal interface before broadening it. | **Ponytail** for dependencies, abstractions, state and scope. Use **Superpowers systematic-debugging** for unclear causes. Add a regression check when the bug could recur. |
| **4. Verify** | Run the smallest meaningful check, inspect its actual result, then run the applicable suite. Exercise the ordinary UI or API path and at least one relevant failure. Test keyboard and status feedback for changed UI, restart for durability changes, and scoped readback for lifecycle outcomes. | **Superpowers verification-before-completion**. Use browser QA with **gstack qa-only** as a checklist when it fits. Record command, exit result, test counts, fixture or provider environment, and evidence location. |
| **5. Review** | Give the reviewer the outcome, baseline, exact diff and untracked paths, relevant sources, test output, risk decisions, and open questions. Ask for concrete defects with file, impact, and smallest fix. Reproduce or verify findings against current code, record dispositions, and rerun affected checks. | **Ponytail review** for needless complexity. Use **gstack review** for a focused pre-landing pass. Use the model guidance above for independent or architectural review. Follow the authorization rules in `AGENTS.md` for external calls and releases. |
| **6. Improve and hand off** | Update the milestone only when its gate is evidenced. Append or complete the build-log entry. When a material failure occurs, turn it into one durable guard and give it an owner. Confirm the guard catches the original case when reproducible. Name the next action and its dependency. | **Ponytail** for the smallest guard that works. Prefer a test, invariant, or replayable QA step. Update `AGENTS.md` only when the lesson applies to future work, and record what would justify revisiting a shortcut. |

### Ponytail at every stage

Test whether the work is needed now. Then look for an existing project path, a standard-library or native feature, or an existing dependency before writing new code. Choose the smallest readable change that handles the actual behavior. Keep validation, permission boundaries, recovery, accessibility, and evidence checks. If a deliberate shortcut has a real ceiling, name that ceiling and the trigger for replacing it in the build log or a `ponytail:` comment.

### Skill availability

The 30 November 2026 workstation check found Ponytail in `CWELO HQ/Skills/ponytail-main.zip`, Superpowers in Claude Code’s plugin cache, gstack in the shared Skills directory, and the Graphify CLI and skill locally. The workflow uses the relevant techniques and can run with Git, Node and browser QA on another machine. Read a selected skill before running it. Treat an archive or directory as a reference until the current agent can invoke it. [Ponytail](https://github.com/dietrichgebert/ponytail) · [Superpowers](https://github.com/obra/superpowers) · [gstack](https://github.com/garrytan/gstack) · [Graphify](https://github.com/Graphify-Labs/graphify)

## Research for a slice

Start with `CormaResearch/README.md` in the directory beside this repository. Read the named sections, then check a current provider source when a decision depends on permissions, fields, or behavior. Keep the source, what it supports, and the MAIAM decision together.

| Decision | Start here | What to take into MAIAM |
| --- | --- | --- |
| Connections, capabilities and failure recovery | `Docs/02-connectors-and-slack.md`, [Corma integration guide](https://support.corma.io/docs/connectors/general-information-about-integrations), [Corma sync failures](https://support.corma.io/docs/connectors/how-to-understand-sync-failures), [Slack member list](https://docs.slack.dev/reference/methods/users.list/), [Slack user object](https://docs.slack.dev/reference/objects/user-object/) | Per-connection status, coverage, last complete observation, and actionable recovery. Map Slack member type and privilege separately from lifecycle state. Use sanitized diagnostics and confirm tenant-specific behavior in the sandbox. |
| People, matching and mapping | `Docs/01-product-and-navigation.md`, `Docs/03-identity-and-mapping.md`, and the Users, person profile, and HR Properties sections of `Screenshots/SCREEN-NOTES.md` | A searchable people inventory, accounts recorded under the person, distinct HR and app state, and source-labelled review of uncertain matches or field conflicts. |
| Leaver case, reviews and export | `Docs/04-lifecycle-and-iso.md` and the Provisioning and Access Reviews sections of `Screenshots/SCREEN-NOTES.md` | A case with a result per app. Show the intended action, app owner, reported completion, fresh observation, and unresolved access. Use a redacted pilot checklist to decide what belongs in the export. |
| Reported friction and MAIAM gaps | `Reviews-and-Findings/G2-WORKFLOW-FINDINGS.md` and the sibling `MAIAM-INDEPENDENT-REVIEW-2026-11-30.md` | Turn a concrete problem into a fixture, operator QA scenario or explicit unknown. Confirm review findings against the current code before carrying work forward. |

Label evidence **observed** for what the recording shows, **documented** for public provider or vendor claims, **reproduced** for a MAIAM result with a named test environment, and **proposed** for a design choice. Use the Corma recordings for workflow order, table information, controls and failure-state ideas. Design the layout, visual hierarchy, components and copy for MAIAM. Reopen wider competitor research when a specific decision remains unanswered.

## Engineering record and review handoff

Open or continue one entry in [BUILD_LOG.md](BUILD_LOG.md) per focused slice. List every tracked and untracked path you changed and one short purpose per path or tightly related group. Use `git status --short --untracked-files=all` and scoped diffs at start and finish, and compare against what was already present. For a path with inherited edits, describe the part changed by your slice. Use a commit or review link when one exists. Log material decisions, issues, failed checks, retries, and their outcomes. Keep credentials, owner links, raw provider bodies and personal data out of the record. This log records engineering work. The product’s runtime ledger records application events.

```markdown
## YYYY-MM-DD — Slice or task

- Baseline and status: branch, starting commit, inherited work, implementation state.
- Outcome and evidence: operator problem, sources, assumptions, planned acceptance checks.
- Decisions: choice, reason, and what would change it.
- Files: every changed path or grouped paths, their purpose, and the scope of inherited edits.
- Verification: commands and results, browser or provider checks, failed attempts, and unverified items.
- Review: reviewer and scope, findings, disposition, and checks rerun.
- Follow-up: root cause and durable guard when needed, or the next slice and its dependency.
```

For a small change, combine fields into a short entry. For a handoff, send the latest entry, active plan, scoped diff and untracked file paths, and evidence links. Ask the next agent to identify conflicts or unknowns before it starts. A reviewer can recheck any material claim from those inputs.

Give user updates in the same order as the plan. Name the chapter, the part number out of that chapter’s total, its short purpose, and its actual state. Say whether the result is fixture-tested, sandbox-verified, or still planned, and name the next part.

Carry routine implementation and verification through the next authorized step. Bring the user in when a consequential decision or an authorization boundary requires their input. Continue independent local work while an external verification step is pending.
