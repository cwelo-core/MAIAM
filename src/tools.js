// Server-owned tool catalogue. Risk and the accepted action shape are decided
// HERE, never by the calling agent or by text an agent happened to read.
// Adapters are simulated (and labelled); real adapters must keep their own
// provider credential in MAIAM's process environment, never in an agent.
export const toolCatalog = Object.freeze({
  'crm.lookup': {
    arguments: { customer: { maxLength: 160, type: 'string' } },
    label: 'Read customer record',
    risk: 'low',
    run: ({ customer }) => ({ customer, plan: 'Team', openTickets: 2, simulated: true })
  },
  'llm.generate': {
    arguments: {
      maxOutputTokens: { maximum: 1_000_000, minimum: 1, type: 'integer' },
      prompt: { maxLength: 24_000, type: 'string' }
    },
    label: 'Call language model',
    risk: 'low'
  }, // dispatched by the server with budget control
  'email.send': {
    arguments: {
      body: { maxLength: 12_000, type: 'string' },
      subject: { maxLength: 240, type: 'string' },
      to: { maxLength: 254, type: 'string' }
    },
    label: 'Send external email',
    risk: 'high',
    run: ({ to, subject }) => ({ status: 'queued', to, subject, simulated: true })
  },
  'payments.refund': {
    arguments: {
      amountEur: { type: 'number' },
      customer: { maxLength: 160, type: 'string' }
    },
    label: 'Issue refund',
    risk: 'critical',
    run: () => ({ simulated: true })
  },
  'db.drop_table': {
    arguments: { table: { maxLength: 128, type: 'string' } },
    label: 'Drop database table',
    risk: 'critical',
    run: () => ({ simulated: true })
  }
});

export const riskOf = (tool) => toolCatalog[tool]?.risk ?? 'unknown';

export class ToolContractError extends Error {}

// This stops argument smuggling and absurdly large payloads before policy
// evaluation. It is deliberately not an "injection detector": language in a
// prompt may still be hostile, which is why authority is separately enforced.
export function validateToolArguments(tool, args) {
  const contract = toolCatalog[tool]?.arguments;
  if (!contract) return;
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(contract, key)) throw new ToolContractError(`${tool} does not accept ${key}.`);
  }
  for (const [key, value] of Object.entries(args)) {
    const rule = contract[key];
    const actualType = Number.isInteger(value) ? 'integer' : typeof value;
    if (rule.type === 'number' ? typeof value !== 'number' || !Number.isFinite(value) : actualType !== rule.type) {
      throw new ToolContractError(`${tool}.${key} must be a ${rule.type}.`);
    }
    if (typeof value === 'string' && value.length > rule.maxLength) throw new ToolContractError(`${tool}.${key} is too long.`);
    if (typeof value === 'number' && (value < (rule.minimum ?? -Infinity) || value > (rule.maximum ?? Infinity))) {
      throw new ToolContractError(`${tool}.${key} is outside the permitted range.`);
    }
  }
}
