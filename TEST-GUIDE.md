# MAIAM chapter test guide

Use the [local sample workspace](http://127.0.0.1:4328/#connections) to test the built chapters together. It uses synthetic records and discards its changes when the demo process restarts. If the preview is offline, run this from the MAIAM repository in PowerShell:

```powershell
$env:MAIAM_DEMO_PORT = '4328'
npm.cmd run demo
```

## One complete sample walkthrough

| Chapter | What to do | What to check |
| --- | --- | --- |
| 1 · Connector cards and checks | Enter MAIAM and open **Connections**. Click **Review Slack checks** on the Slack card. | Slack shows **Connected** with a "24 hours old" reason (the sample read is three days old). Google Workspace, Microsoft Entra ID, Okta and GitHub show **Unavailable** with no button. Focus moves to the **Connect Slack** heading, and the summary reads **7 of 7 checks passed**. The card shows the workspace name, "2 reads" and "0 writes" chips, and a **What MAIAM does with Slack** panel shows both permissions as **Granted**. Other states need a restart with `MAIAM_DEMO_NO_TOKEN=1` (card says **Available**, "No token on the server"), `MAIAM_DEMO_AUTH_REJECTED=1` (click **Sync members**: red border, "⚠ 2 reads", **Retest** and **Review Slack checks** buttons, and a **!** on the Connections nav item on every page) or `MAIAM_DEMO_SLACK_SCOPES=users:read` (**users:read.email** shows **Missing**). |
| 1 · Connect and observe | Enter MAIAM. In **Connections**, click **Sync members**. | The connection is read-only. Check the workspace name, last complete read and email coverage. The member list shows an admin, a guest, a deactivated account and a primary owner. |
| 2 · Compare and link | Click **Use accounts in identity preview**, then **Load example** and **Preview mapping**. | The results identify the Slack workspace, time and source. Morgan is departed in the roster while Slack shows `U02` as active. Missing or ambiguous accounts stay in review. |
| 2 · Confirm the match | On Morgan’s row, click **Confirm link**. | **Link saved** appears for the exact roster person and Slack account. The match itself changes no access. |
| 3 · Open the task | Click **Create offboarding task**. Click **Check Slack read** before syncing again. | Morgan’s task is assigned to **Workspace owner**. The opening read is too old for the check, so the task remains **Awaiting removal**. |
| 3 · Check active access | Return to Connections, click **Sync members**, then return to Identity preview and click **Check Slack read**. | The exact account is **Still active after task**. |
| 3 · Simulate removal | In Connections click **Simulate Morgan removal**, then **Sync members**. Return to Identity preview, record owner confirmation if desired, and click **Check Slack read**. | MAIAM shows **Verified removed** for the sample Slack read. Owner confirmation is listed separately. The simulation changes sample data only. |
| 3 · Offboarding board and steps | On Identity preview, read the four board tiles above the task list (**Upcoming**, **Ongoing**, **Needs attention**, **Verified**) and the three steps under Morgan's task. Click a tile to filter. After **Check Slack read** shows **Still active after task**, click **Retry step** or **I did this manually** on the failed step. | Counts match the tasks. **Needs attention** holds a still-active or unreadable task. **I did this manually** marks only that step done and never turns the task **Verified**; only a fresh Slack read showing the account deactivated does. The Overview Offboarding card shows the same four counts. |
| 3 · Export the evidence | Click **Download evidence** on Morgan’s task and open the JSON file. Open **Evidence reference** beside Morgan’s name to compare the reference. | The report says `sample`, scopes the decision to `TDEMO` and `U02`, records owner confirmation separately, and links to the displayed task reference. Exporting before verification shows an unresolved result. |
| 3 · Reopen the page | Reload and return to Identity preview. | The task and its recorded result are still visible. A demo process restart resets the sample. |

For a second run, restart the demo process. To check a disconnect, you can disconnect the sample workspace and click **Check Slack read**. The task remains visible and the read is shown as unavailable. Reconnect with the sample workspace ID `TDEMO` before syncing again.

## Live Slack sandbox

Chapter 1, Part 4 was run on 3 December 2026 against the owner's Cwelo workspace (Connected, 7 of 7 checks, members listed). The spare-user deactivate check is still open. For a new run, use the official Slack app installation and scopes `users:read` and `users:read.email`. Supply the token locally to the regular server through `MAIAM_SLACK_TOKEN`. Use test accounts a workspace administrator is allowed to manage. The regular app does not have a simulation button. [Slack scope reference](https://docs.slack.dev/reference/methods/users.list/) · [MAIAM setup](README.md#slack-test-connection)

Provider verification requires a complete post-task read of the exact account and workspace with an explicit Slack deactivation flag. A missing account, incomplete read or owner confirmation alone leaves provider verification unavailable. The in-progress sync check is intended for the single local server. The export describes the account at its recorded observation time.
