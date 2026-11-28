// Adapter for an OpenAI Agents SDK function tool's execute handler.
// In an app using @openai/agents, pass refundTool.execute to functionTool(...).
import { executeApprovedAction, governedAction } from './governed-action.mjs';

export function createRefundTool({ agentKey, baseUrl, fetchImpl }) {
  const actionFor = ({ amountEur, customer }) => ({
    args: { amountEur, customer },
    tool: 'payments.refund'
  });
  return {
    description: 'Issue a customer refund only when MAIAM explicitly authorises it.',
    name: 'issue_customer_refund',
    execute: ({ amountEur, customer }) => governedAction({
      action: actionFor({ amountEur, customer }), agentKey, baseUrl, fetchImpl
    }),
    executeAfterApproval: ({ amountEur, customer, decisionId }) => executeApprovedAction({
      action: actionFor({ amountEur, customer }), agentKey, baseUrl, decisionId, fetchImpl
    })
  };
}
