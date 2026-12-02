# MAIAM instructions for Claude Code

@AGENTS.md

Use [AGENTS.md](AGENTS.md) for the engineering rules, [ENGINEERING_LOOP.md](ENGINEERING_LOOP.md) for workflow and handoff, and [PLAN.md](PLAN.md) for the active slice.

When asked for an independent review, start with [REVIEW_CONTEXT.md](REVIEW_CONTEXT.md) and the relevant [build-log entry](BUILD_LOG.md). Compare the baseline with the current scoped diff and include untracked files. Stay read-only unless edits are explicitly requested. Start with material findings and cite the affected file, decision or acceptance gate. Check identity and workspace isolation, provider capabilities, stale or partial sync behavior, approval and retry safety, evidence claims, and the simplest viable test. Report what you read or tested and what remains unverified.
