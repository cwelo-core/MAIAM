# MAIAM Competitor Research

Research date: 2026-11-28. This document separates externally verified statements from product hypotheses.

## Verified market signals

### Corma (Paris)

- **Verified:** Corma says it was founded in Paris in 2023 and positions itself around SaaS management and identity governance. Its help centre names Samuel Bismut (CTO), Heloise Rozes (CEO), and Nikolai Fomm (COO), and reports a EUR3.5m seed round in December 2025. Source: <https://support.corma.io/docs/get-started-with-corma/what-is-corma?lang=fr>.
- **Verified:** Corma describes AI-agent governance as treating each agent as a non-human identity with least privilege, access reviews, and audit trails. Source: <https://www.corma.io/platform/ai-agent-automation>.
- **Verified:** Its custom-agent documentation describes isolated browser sessions, user-managed login in a secure browser, and agent workflows for SaaS provisioning, deprovisioning, and license extraction. It says agents run on its AWS infrastructure in the Paris region and cites several model providers. Source: <https://support.corma.io/docs/connectors/custom-agent>.

### Adjacent platforms

- **Verified:** Okta's October 2026 material describes agent-specific identity, named owners, short-lived task-scoped tokens, policy enforcement at an external gateway, tool-call logging, and a stop capability. Source: <https://www.okta.com/content/dam/okta-www/en_us/resources/datasheets/okta-ai-agents-nist-identity-tenets.pdf>.
- **Verified:** OpenAI's published Codex safety overview highlights sandboxing/approvals, identity and credentials, network controls, and agent-native telemetry/audit trails. Source: <https://openai.com/index/running-codex-safely/>.
- **Verified:** Mollie documents that test-mode payments are isolated from live data, expose a hosted test checkout, and still invoke webhooks. Source: <https://docs.mollie.com/reference/testing>.
- **Verified:** OpenAI's pricing page lists model and tool pricing separately, which supports storing token usage separately from calculation assumptions. Source: <https://platform.openai.com/pricing/>.

## Practical inspiration (do not copy)

| Observed pattern | MAIAM interpretation |
| --- | --- |
| Corma joins SaaS/access operations with browser automation. | Keep the agent registry operational: owner, lifecycle, tool scope, and an action history in one place. Do not copy its browser training flow or visual language. |
| Okta treats agents as distinct identities and enforces outside the model. | Make the policy decision a backend boundary and bind it to an exact action digest. |
| Provider guidance emphasizes approvals and telemetry. | Make a reviewer decision and evidence chain first-class product objects, not chat text. |
| Mollie test mode mirrors the flow without live funds. | Demonstrate checkout and entitlement state only with test credentials and verified webhooks. |

## MAIAM position

MAIAM is not a general SaaS-management suite, an identity provider, or a model provider. The initial wedge is a lightweight control plane for small teams running consequential OpenAI-based agents: identity, deterministic action policy, approval, cost/budget evidence, and an audit ledger in one coherent workflow.

## Product hypotheses to validate

- Teams will prefer a small, transparent enforcement layer over adopting a full IAM/GRC platform for early agent pilots.
- Combining policy decisions with per-agent cost evidence will make budget owners more willing to approve useful automations.
- A distinctive black cat sentinel will be more memorable and trustworthy than generic AI visual tropes, provided the interface remains rigorous and accessible.

These are hypotheses, not market facts. Validate them through customer interviews and task-based usability tests before making positioning claims.
