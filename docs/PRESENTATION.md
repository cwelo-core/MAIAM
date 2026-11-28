# MAIAM presentation guide

The editable slide deck is [MAIAM-IAM-for-AI-Pitch-Deck.pptx](MAIAM-IAM-for-AI-Pitch-Deck.pptx).

## The seven-slide story

1. **Control what AI agents can do** — MAIAM is IAM for AI: a central authority layer for agent identity, policies, approvals, budgets, and evidence.
2. **The problem** — AI agents increasingly touch customer data, external communications, and money. A company needs one place to decide whether each action may run.
3. **The authority layer** — MAIAM identifies the agent, applies server-owned policy, reserves model spend, and records the result. The browser displays state; it does not authorize.
4. **One company rule** — show the refund policy: EUR 60 runs, EUR 250 waits for owner approval, and EUR 5,000 is blocked.
5. **One authority across every agent framework** — OpenAI function-tool and Python/custom wrappers call the same MAIAM gateway. Their business tools do not decide policy themselves.
6. **What the demo proves today** — distinguish the working enforcement path from next production work. This slide is intentional: it makes claims credible rather than underselling the MVP.
7. **Close** — agents receive an identity and scoped authority; people retain control over consequential actions.

## What to say about the MVP

Say **“the demo proves the enforcement path”**, not “everything is production-ready.” The real, demonstrable capabilities are agent identity, policy enforcement, exact approvals, budget control, audit evidence, persistence, MCP governance, and the framework wrappers.

Say the CRM, email, and refund integrations are **simulated and labelled**. Real provider credentials, production availability, SSO, and full connector hardening are the next work.

## Visual rules

- Use the black-cat sentinel asset in `public/assets/maiam-sentinel.png` as the premium brand companion.
- Keep the graphite canvas, soft ivory text, violet accent, teal for allowed, amber for approval, and red for blocked.
- Do not add gradients, generic AI art, cartoon emoji, fake metrics, or compliance claims.
- Keep the pitch direct. MAIAM is a runtime authority layer, not a dashboard-only product.
