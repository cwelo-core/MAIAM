// Server-owned tool catalogue. Risk is decided HERE, never by the calling agent.
// ponytail: adapters are simulated (labelled as such in results); swap run() for real integrations.
export const toolCatalog = Object.freeze({
  'crm.lookup': {
    label: 'Read customer record',
    risk: 'low',
    run: ({ customer }) => ({ customer, plan: 'Team', openTickets: 2, simulated: true })
  },
  'llm.generate': { label: 'Call language model', risk: 'low' }, // dispatched by the server with budget control
  'email.send': {
    label: 'Send external email',
    risk: 'high',
    run: ({ to, subject }) => ({ status: 'queued', to, subject, simulated: true })
  },
  'payments.refund': { label: 'Issue refund', risk: 'critical', run: () => ({ simulated: true }) },
  'db.drop_table': { label: 'Drop database table', risk: 'critical', run: () => ({ simulated: true }) }
});

export const riskOf = (tool) => toolCatalog[tool]?.risk ?? 'unknown';
