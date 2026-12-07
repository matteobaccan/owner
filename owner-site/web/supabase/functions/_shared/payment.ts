import { serviceRpc } from './http.ts';
import { refundTransaction, type PaystackTransaction } from './paystack.ts';

export async function settleVerifiedPayment(
  reference: string,
  transaction: PaystackTransaction,
): Promise<string> {
  const state = await serviceRpc<string>('confirm_paystack_payment', {
    p_payment_reference: reference,
    p_transaction_id: String(transaction.id),
    p_amount_pesewas: transaction.amount,
    p_currency: transaction.currency,
  });
  if (state !== 'refund_pending') return state;

  const claim = await serviceRpc<{ transaction_id: string; amount_pesewas: number }[]>(
    'claim_paystack_refund',
    { p_payment_reference: reference },
  );
  const refund = claim[0];
  if (!refund) return 'refund_pending';

  const result = await refundTransaction(Number(refund.transaction_id), refund.amount_pesewas);
  if (result.status !== 'success') return 'refund_pending';

  const refundReference = result.refund_reference ?? result.reference ?? refund.transaction_id;
  await serviceRpc<boolean>('confirm_paystack_refund', {
    p_payment_reference: reference,
    p_refund_reference: refundReference,
  });
  return 'refunded';
}
