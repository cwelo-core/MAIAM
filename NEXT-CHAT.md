# Handoff to the next chat (2 December 2026)

Paste the prompt at the bottom into a new Agent chat. Everything the new chat needs is in the files it names.

## State right now

- `MAIAM/` is a Git repository on branch `docs/workforce-iam-engineering`. Nothing from the workforce slices is committed: 14 tracked files are modified and 15 paths are untracked. Ask the owner before committing or branching.
- `npm test`: 63 pass. `npm run test:ui`: 12 pass (Playwright, real clicks). `npm run check:encoding`: clean. All re-run by the audit on 2 December.
- Built so far:
  - Corma-structured shell and Overview.
  - Slack read (members, status, type, role, scopes).
  - Identity preview against a pasted roster, and owner-confirmed links.
  - Manual offboarding tasks with readback and evidence export.
  - Optional background re-sync.
  - **The Connections page:** five connector cards with Corma's states, and the "Connect Slack" panel with six checks.
  - Sample workspace (`npm run demo`, port 4324).
- Slack is the only connector. It is read-only. Setup is one server-side token in `MAIAM_SLACK_TOKEN`. There is no token field on the page, by design.
- The audit of the Connections slice is in `AUDIT-2026-12-02.md`. It found no critical defects, six medium defects and one high process risk (the uncommitted tree).

## Next task: fix the audit findings, then the live Slack test

Build one finding at a time, with a test each time (rules in `AGENTS.md` and `LESSONS.md`). Finding numbers refer to `AUDIT-2026-12-02.md`, section 4.

1. **Finding 1 (security).** Reject owner POSTs whose `Origin` does not match the host, or require `application/json` on every POST. Add one server test with a form-encoded POST.
2. **Finding 3 (state).** A disconnected workspace whose reconnect failed with a missing permission or the wrong workspace shows Needs configuration. Add the unit test.
3. **Findings 2, 7, 8 (connectivity).** The rejected-token fix text ends with "then select Sync members". Read-based checks say they describe the last read and give its time. A missing scope or wrong workspace marks "Slack accepts the token" as passed. `SLACK_TOKEN_REQUIRED` gets its own message. Optional, if small: tie the stored read to a short hash of the token.
4. **Finding 4 (integration).** Show the 1,000-account preview limit as a check, unless the owner chooses to raise the limit.
5. **Finding 5 (Corma card).** Workspace name under "Slack", read and write count chips, a warning on a failing read, a red border for Invalid credentials, "Last check" plus "Reason" from `lastAttempt`, Disconnect on the card, and a warning on the Connections sidebar item. "Retest" replaces "Connect Slack" on an Invalid-credentials card (finding 10).
6. **Findings 9, 11, 12, 13 (quality).** Show every reason that applies, use one 24-hour constant and one message set, fix the `aria-label` on the card grid, and add a keyboard path to the focus test.
7. **Then** the owner's live Slack test below.

Wait for the owner's answers on finding 6 (no-token state) and finding 17 (branch and commit) before changing those.

## Corma visuals: what we have

- Docs: `CormaResearch/Docs/02-connectors-and-slack.md`, roadmap section 4b.
- HD screenshots: `CormaResearch/Screenshots/HD/INDEX.md` lists the video frames.
- HD docs pack: `CormaResearch/Screenshots/HD/docs/DOCS-INDEX.md` lists the files, which sit inside `corma-docs-hd-part01.zip` to `part06.zip`. The connector screens are in parts 05 and 06. `AUDIT-2026-12-02.md`, section 6, names the exact files to extract:
  - status definitions
  - the error card and the "Credentials likely invalid" popover
  - the Manage and Disconnect card
  - the read and write chips
  - Corma's Slack setup
- Extract only those entries to a temporary folder. Never copy Corma images, logos or text into `public/`.
- Still missing: Corma's OAuth connect flow, as a live recording.

## Live Slack test (owner's own workspace)

Never paste a token into chat. Set it as an environment variable on the owner's machine only.

1. Go to api.slack.com/apps, choose Create New App, From scratch. Name it "MAIAM test" and pick the test workspace.
2. OAuth & Permissions, Bot Token Scopes: add `users:read` and `users:read.email`.
3. Click Install to Workspace and approve. Copy the Bot User OAuth Token (starts with `xoxb-`).
4. In PowerShell, in the `MAIAM` folder:
   `$env:MAIAM_SLACK_TOKEN = "xoxb-your-token"`
   `$env:MAIAM_WORKFORCE_WORKSPACE_ID = "slack-test"`
   `$env:MAIAM_WORKFORCE_DB_PATH = ".maiam\slack-test.sqlite"`
   `npm start`
5. Open the sign-in link the server prints. Go to Connections and click Sync members.
6. Check: the workspace name, the member list, Active vs Deactivated, guests and bots, and that emails appear.
7. Leaver test: in Slack, deactivate a test account you are allowed to manage, click Sync members, and confirm it shows Deactivated and the Overview updates.
8. Stop the server when done. Revoke the token in the Slack app page if you do not need it.

## Open decisions for the owner

- Shared sync marker across processes (existing compare-and-save already refuses stale writes, so this is hardening).
- Correcting a link confirmed against the wrong roster person (a new feature; currently a known gap).
- Real sign-in and roles before any pilot (Phase 1, Chapter 4, Part 2).
- Amend `MAIAM-MASTER-ROADMAP.md` section 1 to match the "replica or better" decision.

## Prompt to paste into the new chat

```text
You are continuing MAIAM, a workforce identity and access governance product built as a Corma replica or better.

Read these first, in order:
1. MAIAM/NEXT-CHAT.md
2. MAIAM/AUDIT-2026-12-02.md (sections 4, 6 and 9)
3. MAIAM/AGENTS.md
4. MAIAM/LESSONS.md
5. The last 30 lines of MAIAM/BUILD_LOG.md

Start every slice by running `git status` and `git branch --show-current` from inside MAIAM/. Record the branch.

Task: the "Next task" list in NEXT-CHAT.md. Fix the audit findings in that order, one finding at a time:
- Write or extend the failing test first: test/connections.test.js for state and check logic, test/server.test.js for server security, and ui-test/click-through.spec.js for anything on the page.
- Make the smallest change that passes. Keep state and check logic in public/connections.js. Do not add a dependency.
- After each finding, run `npm test`, `npm run test:ui` and `npm run check:encoding`.

For the Corma card (finding 5):
- Extract only the files listed in AUDIT section 6 from CormaResearch/Screenshots/HD/docs/*.zip to a temp folder, and look at them.
- Match the structure: name and connection subtitle, read and write chips, status row, actions, error border, Last check and Reason.
- Use MAIAM's own wording, icons and colours. Never copy Corma images, logos or text.
- Take a screenshot of MAIAM's Connections page at 1440px and 375px, and compare it side by side with Corma's grid. Say what still differs.

Do not change these without the owner's answer:
- Finding 6: the no-token state.
- Finding 17: branching and committing.
- The token versus OAuth route.
Ask, and keep building the other findings meanwhile.

Rules:
- Never ask for, print or store a Slack token. The token is set only in the owner's PowerShell.
- Use test data and the owner's own Slack workspace only.
- Stop only processes this session started. Match on test ports 4391 and up, never on the script name.
- Edit files with the edit tools, never with PowerShell Get-Content or Set-Content.

When done:
- Add a BUILD_LOG.md entry and a PLAN.md status line.
- Mark each audit finding as fixed, deferred (with the reason) or waiting on the owner.
- Tell the owner plainly what was verified and what was not, with the test counts you saw.
- Then offer to walk the owner through the live Slack test in NEXT-CHAT.md.
```
