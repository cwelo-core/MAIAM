// Mollie in TEST MODE only. Payment status is always fetched from Mollie server-side;
// webhook bodies and browser redirects are treated as hints, never as proof of payment.
const API = 'https://api.mollie.com/v2';

export function mollieConfigured() {
  const key = process.env.MOLLIE_TEST_API_KEY;
  if (!key) return false;
  if (!key.startsWith('test_')) throw new Error('MOLLIE_TEST_API_KEY must be a test-mode key (test_...). Live keys are refused.');
  return true;
}

async function mollie(path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env.MOLLIE_TEST_API_KEY}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(15_000)
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`Mollie request failed (${response.status}): ${body.detail ?? 'unknown error'}`);
  return body;
}

export async function createPayment({ amountEur, description, redirectUrl, webhookUrl, metadata }) {
  const payment = await mollie('/payments', {
    body: JSON.stringify({
      amount: { currency: 'EUR', value: amountEur.toFixed(2) },
      description,
      metadata,
      redirectUrl,
      ...(webhookUrl ? { webhookUrl } : {}) // Mollie cannot reach localhost; set MOLLIE_WEBHOOK_BASE_URL behind a tunnel.
    }),
    method: 'POST'
  });
  return { checkoutUrl: payment._links?.checkout?.href, id: payment.id, mode: payment.mode, status: payment.status };
}

export async function fetchPayment(id) {
  const payment = await mollie(`/payments/${encodeURIComponent(id)}`);
  return { amount: payment.amount, id: payment.id, mode: payment.mode, status: payment.status };
}
