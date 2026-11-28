# MAIAM two-minute demo script

**Target duration:** about two minutes  
**Note:** text in square brackets is an on-screen cue, not narration.

“What happens when you give an AI agent access to customer data, an email button, a budget — and internal company information?

Most teams just pray to God that it behaves.

We thought that was not a security strategy. So we are building MAIAM.”

[Show **Access map**.]

“MAIAM is identity and access management for AI agents. Instead of allowing an agent to call tools directly, every action comes through MAIAM first.

This customer-support agent has an identity, an accountable owner, a defined tool set, and a budget.

The rules are simple: green actions can run, amber actions need my approval, and red actions are never delegated.”

[Show the agent activity beginning.]

“First, the agent looks up a customer. That is low risk, so MAIAM allows it immediately.”

[Show the new activity in the dashboard.]

“Next, it asks a model to draft a reply. Before the model runs, MAIAM reserves the worst-case cost. Afterwards, it settles the request against the reported usage.

So the agent cannot quietly run up a bill.”

[Open **Approvals** when the email request appears.]

“Now it wants to email the customer. Email is higher risk, so the agent stops and waits for me.

I am not approving unlimited email access. I am approving this exact request.”

[Click **Approve exact request**.]

“MAIAM binds approval to the exact action. If the agent changes the recipient afterwards, it is refused. If it tries to reuse the same approval, it is refused again.”

[Show the blocked refund and undeclared-tool events.]

“Then it tries to issue a refund. That is critical risk, so MAIAM blocks it completely.

It also tries an undeclared database tool. Blocked again — because an agent only gets the access it was explicitly given.”

[Open **Spend**.]

“This oversized model request is stopped before the provider is called. No surprise spend. No tokens bought.”

[Return to **Access map**. Show the sub-agent, then use **Kill switch**.]

“Finally, the agent creates a sub-agent. But when I suspend the parent, the sub-agent loses access too.”

[Open **Audit log**.]

“Every decision is recorded in MAIAM’s hash-linked audit log: which agent did what, why it was allowed or blocked, and what it cost.

MAIAM makes AI agents useful — without leaving them unchecked.”
