import {
  allowedOrigin,
  authenticatedUser,
  jsonResponse,
  preflightResponse,
  requiredEnv,
  serviceRpc,
} from '../_shared/http.ts';
import { initializeTransaction } from '../_shared/paystack.ts';

type CheckoutOrder = {
  order_id: string;
  payment_reference: string;
  amount_pesewas: number;
};

function checkoutItems(body: { items?: unknown }): { product_id: unknown; quantity: unknown }[] {
  return Array.isArray(body.items)
    ? body.items.map((item: { product_id?: unknown; quantity?: unknown }) => ({
        product_id: item.product_id,
        quantity: item.quantity,
      }))
    : [];
}

async function createCheckoutOrder(
  userId: string,
  body: Record<string, unknown>,
  items: { product_id: unknown; quantity: unknown }[],
): Promise<CheckoutOrder[]> {
  return serviceRpc<CheckoutOrder[]>('create_checkout_order', {
    p_customer_id: userId,
    p_items: items,
    p_customer_name: body.customer_name,
    p_phone: body.phone,
    p_region: body.region,
    p_city: body.city,
    p_neighborhood: body.neighborhood ?? '',
    p_delivery_address: body.delivery_address,
    p_delivery_instructions: body.delivery_instructions ?? '',
  });
}

async function startPaystackCheckout(
  request: Request,
  siteUrl: string,
  email: string,
  order: CheckoutOrder,
): Promise<Response> {
  try {
    const callbackUrl = new URL('swift-delivery/', `${siteUrl.replace(/\/+$/, '')}/`).toString();
    const transaction = await initializeTransaction({
      email,
      amount: order.amount_pesewas,
      currency: 'GHS',
      reference: order.payment_reference,
      callback_url: callbackUrl,
      channels: ['card', 'mobile_money'],
      metadata: { order_id: order.order_id },
    });
    if (!transaction.authorization_url || transaction.reference !== order.payment_reference) {
      throw new Error('Paystack returned an invalid checkout response');
    }
    return jsonResponse(request, {
      authorization_url: transaction.authorization_url,
      payment_reference: transaction.reference,
      order_id: order.order_id,
    });
  } catch (error) {
    await serviceRpc<boolean>('fail_paystack_payment', {
      p_payment_reference: order.payment_reference,
    });
    console.error('Paystack checkout initialization failed', error);
    return jsonResponse(
      request,
      { error: 'Paystack could not start this payment. Your product reservation was released.' },
      502,
    );
  }
}

async function handleCheckout(request: Request): Promise<Response> {
  try {
    requiredEnv('PAYSTACK_SECRET_KEY');
    const siteUrl = requiredEnv('SITE_URL');
    const user = await authenticatedUser(request);
    if (!user.email_confirmed_at) {
      return jsonResponse(request, { error: 'Confirm your email before checkout.' }, 403);
    }

    const body = await request.json();
    const items = checkoutItems(body);
    if (!items.length || items.length > 30) {
      return jsonResponse(request, { error: 'Your bag must contain 1 to 30 products.' }, 400);
    }

    const orders = await createCheckoutOrder(user.id, body, items);
    const order = orders[0];
    if (!order?.payment_reference || !Number.isSafeInteger(order.amount_pesewas)) {
      throw new Error('Checkout order was not created');
    }
    return await startPaystackCheckout(request, siteUrl, user.email, order);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Checkout could not be started';
    const status = message.startsWith('Missing server configuration') ? 500 : 400;
    console.error('Checkout request failed', message);
    return jsonResponse(request, { error: message }, status);
  }
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflightResponse(request);
  if (request.method !== 'POST') return jsonResponse(request, { error: 'Method not allowed' }, 405);
  if (!allowedOrigin(request)) return jsonResponse(request, { error: 'Origin not allowed' }, 403);
  return handleCheckout(request);
});
