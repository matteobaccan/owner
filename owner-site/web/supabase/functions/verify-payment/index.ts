import {
  allowedOrigin,
  authenticatedUser,
  jsonResponse,
  preflightResponse,
  serviceRpc,
  supabaseRequest,
  userAuthorization,
} from '../_shared/http.ts';
import { settleVerifiedPayment } from '../_shared/payment.ts';
import { verifyTransaction, type PaystackTransaction } from '../_shared/paystack.ts';

type Order = {
  id: string;
  status: string;
  payment_reference: string;
};

async function findOrder(
  reference: string,
  auth: { apikey: string; authorization: string },
): Promise<Order | undefined> {
  const query = new URLSearchParams({
    select: 'id,status,payment_reference',
    payment_reference: `eq.${reference}`,
    limit: '1',
  });
  const orders = await supabaseRequest<Order[]>(`orders?${query}`, {
    apikey: auth.apikey,
    authorization: auth.authorization,
  });
  return orders[0];
}

function isFinalOrderStatus(status: string): boolean {
  return ['paid', 'completed', 'refunded', 'refund_pending'].includes(status);
}

async function unsettledPaymentResponse(
  request: Request,
  reference: string,
  order: Order,
  transaction: PaystackTransaction,
): Promise<Response | null> {
  if (transaction.reference === reference && transaction.status === 'success') return null;
  if (transaction.status === 'failed') {
    await serviceRpc<boolean>('fail_paystack_payment', {
      p_payment_reference: reference,
    });
    return jsonResponse(request, { status: 'payment_failed', order_id: order.id });
  }
  return jsonResponse(request, { status: 'pending', order_id: order.id });
}

async function handleVerification(request: Request): Promise<Response> {
  try {
    const auth = userAuthorization(request);
    const user = await authenticatedUser(request);
    if (!user.email_confirmed_at) {
      return jsonResponse(request, { error: 'Confirm your email before checking payment.' }, 403);
    }

    const body = await request.json();
    const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
    if (!reference || reference.length > 100) {
      return jsonResponse(request, { error: 'A valid payment reference is required.' }, 400);
    }

    const order = await findOrder(reference, auth);
    if (!order) return jsonResponse(request, { error: 'Order not found.' }, 404);
    if (isFinalOrderStatus(order.status)) {
      return jsonResponse(request, { status: order.status, order_id: order.id });
    }

    const transaction = await verifyTransaction(reference);
    const unsettledResponse = await unsettledPaymentResponse(request, reference, order, transaction);
    if (unsettledResponse) return unsettledResponse;

    const status = await settleVerifiedPayment(reference, transaction);
    return jsonResponse(request, { status, order_id: order.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Payment verification failed';
    console.error('Payment verification failed', message);
    return jsonResponse(request, { error: 'Payment status could not be verified. Please retry.' }, 502);
  }
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflightResponse(request);
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405);
  if (!allowedOrigin(request)) return jsonResponse(request, { error: 'Origin not allowed' }, 403);
  return handleVerification(request);
});
