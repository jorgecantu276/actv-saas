import { HttpError, rpc } from '../../http.ts';
import { verifyDirectPaymentBinding } from './mercado-pago-direct.ts';
import { servicingMode } from './mercado-pago-mode.ts';
import { connectedMercadoPago } from './mercado-pago-oauth.ts';
import { getMercadoPagoPayment, marketplaceFeeEvidence, toMinor } from './mercado-pago.ts';

type Job = {
  order_id: string; attempt_id: string; collector: string; payment_id: string;
  live_mode: boolean; amount: number; expected: number; lease: string;
};

export function releaseObservation(payment: Readonly<Record<string, unknown>>) {
  const { fee, evidence } = marketplaceFeeEvidence(payment);
  const rows = Array.isArray(payment.fee_details) ? payment.fee_details : [];
  const fees = rows.filter(row => row?.type === 'mercadopago_fee');
  const processor = fees.length === 1 && fees[0].fee_payer === 'collector'
    ? toMinor(fees[0].amount) : null;
  const details = payment.transaction_details as Record<string, unknown> | undefined;
  const date = payment.money_release_date;
  const release = typeof date === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(date)
    && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : null;
  return {
    platform: evidence === 'explicit' ? fee : null, processor,
    net: toMinor(details?.net_received_amount), release,
    status: payment.money_release_status === 'released' ? 'released'
      : payment.money_release_status === 'pending' ? 'pending' : null,
    approved: payment.status === 'approved' && payment.status_detail === 'accredited' &&
      payment.captured === true && toMinor(payment.transaction_amount_refunded) === 0,
  };
}

// Only authenticated provider reads. A failed read leaves a short retry lease,
// never a synthetic zero, a second charge, or a bank deposit confirmation.
export async function reconcileMercadoPagoSettlement() {
  const mode = servicingMode();
  const job = await rpc<Job | null>('actv_claim_mp_settlement', { p_live_mode: mode });
  if (!job) return null;
  if (job.live_mode !== mode) throw new HttpError(409, 'mercadopago_settlement_mismatch');
  const seller = await connectedMercadoPago(null, job.order_id);
  if (!seller || seller.collectorId !== job.collector) throw new HttpError(409, 'mercadopago_seller_mismatch');
  const payment = await getMercadoPagoPayment(seller.accessToken, job.payment_id);
  const refunded = verifyDirectPaymentBinding(payment, {
    id: job.payment_id, collector: job.collector, attemptId: job.attempt_id, amount: job.amount, liveMode: mode,
  });
  const adjusted = refunded > 0 || ['charged_back','refunded','in_mediation'].includes(String(payment.status));
  if (adjusted) {
    await rpc('actv_queue_bound_mp_direct_notice', { p_payment_id: job.payment_id, p_live_mode: mode });
  }
  return await rpc<string>('actv_finish_mp_settlement', {
    p_order: job.order_id, p_live_mode: mode, p_lease: job.lease,
    p_observation: {
      ...releaseObservation(payment), adjusted, payment_id: job.payment_id, collector: job.collector,
      amount: job.amount, live_mode: mode, currency: payment.currency_id,
    },
  });
}
