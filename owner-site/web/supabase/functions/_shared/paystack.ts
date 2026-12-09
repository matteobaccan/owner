import { requiredEnv } from './http.ts';

type PaystackEnvelope<T> = {
  status: boolean;
  message: string;
  data: T;
};

export type PaystackTransaction = {
  id: number;
  status: string;
  reference: string;
  amount: number;
  currency: string;
  customer?: { email?: string };
};

async function paystackRequest<T>(path: string, options: {
  method?: string;
  body?: Record<string, unknown>;
} = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`https://api.paystack.co/${path}`, {
      method: options.method ?? 'GET',
      headers: {
        authorization: `Bearer ${requiredEnv('PAYSTACK_SECRET_KEY')}`,
        'content-type': 'application/json',
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const envelope = await response.json().catch(() => null) as PaystackEnvelope<T> | null;
    if (!response.ok || !envelope?.status) {
      throw new Error(`Paystack request failed (${response.status})`);
    }
    return envelope.data;
  } finally {
    clearTimeout(timeout);
  }
}

export function initializeTransaction(body: Record<string, unknown>) {
  return paystackRequest<{
    authorization_url: string;
    access_code: string;
    reference: string;
  }>('transaction/initialize', { method: 'POST', body });
}

export function verifyTransaction(reference: string) {
  return paystackRequest<PaystackTransaction>(
    `transaction/verify/${encodeURIComponent(reference)}`,
  );
}

export function refundTransaction(transactionId: number, amountPesewas: number) {
  return paystackRequest<{ status: string; refund_reference?: string; reference?: string }>(
    'refund',
    {
      method: 'POST',
      body: { transaction: transactionId, amount: amountPesewas },
    },
  );
}

export async function verifyWebhookSignature(rawBody: string, signature: string): Promise<boolean> {
  const secret = requiredEnv('PAYSTACK_SECRET_KEY');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-512' },
    false,
    ['sign'],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(rawBody)),
  );
  const expected = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  if (expected.length !== signature.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  }
  return difference === 0;
}
