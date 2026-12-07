import {
  jsonResponse,
  requiredEnv,
  supabaseRequest,
} from '../_shared/http.ts';
import {
  verifyTransaction,
  verifyWebhookSignature,
} from '../_shared/paystack.ts';
import { settleVerifiedPayment } from '../_shared/payment.ts';

type Order = {
  id: string;
};

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405);

  try {
    requiredEnv('PAYSTACK_SECRET_KEY');
    const signature = request.headers.get('x-paystack-signature') ?? '';
    const rawBody = await request.text();
    if (!signature || !(await verifyWebhookSignature(rawBody, signature))) {
      return jsonResponse(request, { error: 'Invalid webhook signature' }, 401);
    }

    const event = JSON.parse(rawBody) as {
      event?: string;
      data?: { reference?: string };
    };
    if (event.event !== 'charge.success') return jsonResponse(request, { received: true });

    const reference = event.data?.reference;
    if (!reference) return jsonResponse(request, { error: 'Payment reference is missing' }, 400);

    const transaction = await verifyTransaction(reference);
    if (transaction.reference !== reference || transaction.status !== 'success') {
      return jsonResponse(request, { error: 'Paystack transaction is not successful' }, 409);
    }

    const query = new URLSearchParams({
      select: 'id',
      payment_reference: `eq.${reference}`,
      limit: '1',
    });
    const serviceKey = requiredEnv('SUPABASE_SERVICE_ROLE_KEY');
    const orders = await supabaseRequest<Order[]>(`orders?${query}`, {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
    });
    if (!orders[0]) {
      console.error('Verified Paystack payment has no matching order', reference);
      return jsonResponse(request, { error: 'Matching order not found' }, 404);
    }

    const state = await settleVerifiedPayment(reference, transaction);
    if (state === 'not_found') {
      console.error('Paystack payment could not be associated with an order', reference);
      return jsonResponse(request, { error: 'Matching order not found' }, 404);
    }
    return jsonResponse(request, { received: true, status: state });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Webhook processing failed';
    console.error('Paystack webhook processing failed', message);
    return jsonResponse(request, { error: 'Webhook processing failed' }, 500);
  }
});
