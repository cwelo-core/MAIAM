# Handoff to the next chat (3 December 2026)

Paste the prompt at the bottom into a new Agent chat (or another IDE). Everything the new chat needs is in the files it names.

## State right now

- Repo: `MAIAM/`, branch `feat/workforce-connections`, private GitHub repo `cwelo-core/MAIAM`. Nothing is merged to `main`. No pull request.
- Commits on the branch, newest first: P0-A offboarding board (step board, retry, manual), C1 connection card and consent panel (`300e066`), A1 cross-page write guard (`aef7f2f`), docs (`a3dea35`), first workforce slices (`3abccd5`). Check `git log --oneline -6` for the exact hashes; the P0-A commit was amended once.
- Gates at the last full run: `npm test` 81 of 81, `npm run test:ui` 13 of 13, `npm run check:encoding` clean. Re-run all three before trusting this.
- **Live Slack proof done (3 Dec).** Owner's Cwelo workspace: Slack card **Connected**, **7 of 7** checks, real Slack returned the scope list, members listed (two bots and one primary owner with email). The spare-user deactivate check is **not** done (no spare human account). It is queued for a Grok-assisted click session later.

## Plan labels (so nobody mixes them up)

- **Ax** = audit finding, a bug in work already built (`AUDIT-2026-12-02.md`).
- **Px** = new feature from the research (P0-A offboarding board, P0-B unmatched queue, P0-C connection card, P0-D sign-in and roles; P1 agents, failure policy, Slack OAuth, custom roles; P2 reviews, second connector).
- **Cx** = chapter inside Phase 1.

## Done

- A1, C1 (P0-C), P0-A. Live Slack proof (Chapter 1 Part 4, except the spare-user check).
- P0-A detail: each offboarding task has three steps (remove, fresh Slack read, evidence), statuses Pending, Running, Done, Failed, Unverified, Verified. Board tiles Upcoming, Ongoing, Needs attention, Verified. **Retry step** (re-checks the saved read, only on the read step) and **I did this manually** (records the owner action, never marks the task Verified). Evidence JSON gains `task.steps`, `task.board` and step events. Logic lives in `public/offboarding.js` and is imported by `src/server.js`.

## Next, in order

1. **P0-B · Unmatched-accounts queue.** Count chip, filters (no HR match, ambiguous, bot, guest), row selection, **Match selected** for unique exact-email suggestions with a preview and confirm step, real empty state with last read time. Acceptance criteria: `CormaResearch/MAIAM-BUILD-PROMPT.md`.
2. **P0-D · Sign-in and roles** (owner, reviewer, viewer, auditor). Every write records the acting user.
3. **P1 · Slack OAuth** (customer-safe Connect then Allow, encrypted token storage, HTTPS redirect). The env-token route is a builder test only; customers must never create a Slack app or paste a token. This was always planned (Chapter 4, now P1).
4. Optional later: A2 token-hash binding, A5 Manage and Disconnect on the card, remaining A11 duplication.

## How the owner runs the live app (no PowerShell variables needed)

1. In `MAIAM/`, the real settings live in `.env` (gitignored). `.env.example` is only a template. Set `MAIAM_WORKFORCE_WORKSPACE_ID`, `MAIAM_WORKFORCE_DB_PATH` and `MAIAM_SLACK_TOKEN` there.
2. From the `MAIAM` folder (not its parent): `npm start`.
3. Open the printed `Owner sign-in` link. Connections, then Sync members.

Never paste a token into chat. Stop only processes a session started itself.

## Known gaps, stated plainly

- Not verified: a screen reader; a narrow window for the nav warning dot; the spare-user deactivate case on real Slack; a real cross-port page for A1 (the test simulates the headers); keyboard path on **Retry step** with a real failed live task; independent review of P0-A.
- Not built: A2 token binding; Manage and Disconnect on the card; Slack OAuth; real sign-in (still one local owner link); roles.
- Slack "Retest" is a re-sync; Corma's public screenshots show **Reconnect**.

## Review request (Opus, and a second IDE)

Ask a reviewer that did not write the code to read the P0-A diff (`git show <P0-A hash>`) and `src/server.js` task routes, then report only real defects. Prompt:

```text
Review the P0-A offboarding board in MAIAM (branch feat/workforce-connections, newest commit).
Read: MAIAM/NEXT-CHAT.md, MAIAM/AGENTS.md, MAIAM/LESSONS.md, public/offboarding.js,
the task routes in src/server.js (/api/workforce/tasks, /readback, /attest, /step, /evidence),
public/app.js (offboardingTaskRow, loadWorkforceTasks, renderOverview), test/offboarding.test.js,
and the P0-A test in test/server.test.js.

Look for: a way a task can show Verified without a fresh complete Slack read of that exact account;
manual completion or retry changing another step or the task status; stale or double-submitted writes
(compare-and-save in saveOffboardingEvent); evidence leaking names, emails or raw provider data;
board counts that disagree with stored tasks; keyboard or screen-reader gaps on Retry step and the
board tiles; old tasks saved before this change (no steps field).

Rules: do not edit files. Do not ask for or print any token or the owner sign-in link.
Run npm test, npm run test:ui and npm run check:encoding only if you can; say what you did not run.
Report: severity, file and line, what is wrong, how to reproduce, smallest fix. Say plainly what you verified and what you did not.
```

## Cwelo (the owner's GRC product) note

The connect pattern transfers: Connect then Allow, least-privilege scopes, check that each scope was actually granted, every number from a saved read, fixture tests plus one live proof with secrets only in `.env`. It does not transfer as a control collector: GRC needs MFA and control status from the identity provider, evidence per control ID, retention and an auditor export. Slack member lists alone do not satisfy ISO 27001 or SOC 2 controls.

## Prompt to paste into the new chat

```text
You are continuing MAIAM, a workforce identity and access governance product (copy Corma's operator patterns, win on proof, roles and agent governance).

Read first, in order:
1. MAIAM/NEXT-CHAT.md
2. MAIAM/AGENTS.md
3. MAIAM/LESSONS.md
4. MAIAM/PLAN.md (Next implementation slices)
5. The last 40 lines of MAIAM/BUILD_LOG.md
6. CormaResearch/MAIAM-BUILD-PROMPT.md (P0-B and P0-D acceptance criteria)

Start every slice with `git status` and `git branch --show-current` from inside MAIAM/. Record the branch.

Task: P0-B (unmatched-accounts queue), then P0-D. One slice at a time:
- Write the failing test first (test/*.test.js for logic and server, ui-test/click-through.spec.js for the page).
- Smallest change that passes. Keep logic in a DOM-free module. No new dependency.
- After each slice run `npm test`, `npm run test:ui`, `npm run check:encoding`.
- Record in BUILD_LOG.md and PLAN.md, say plainly what was verified and what was not, and ask before committing.

Rules:
- Never ask for, print or store a Slack token or the owner sign-in link. The token lives only in MAIAM/.env on the owner's machine.
- Use test data and the owner's own Slack workspace only.
- Edit files with the edit tools. Never rewrite a file with PowerShell redirection (`>`), Get-Content or Set-Content; they change the encoding. If a file read looks garbled, stop and check the bytes before overwriting.
- Run commands from the MAIAM folder, not its parent.
- Stop only processes this session started.
- Use labels: Ax audit finding, Px feature, Cx chapter.
```
