import { HttpError, rpc } from '../../http.ts';
import { connectedMercadoPago } from './mercado-pago-oauth.ts';
import { getMercadoPagoPayment, listMercadoPagoRefunds, providerId, requestMercadoPago, submitMercadoPagoSandboxRefund, toMinor } from './mercado-pago.ts';

export type MercadoPagoRefund = {
  id: string;
  order_id: string;
  attempt_id: string;
  payment_id: string;
  collector: string;
  amount: number;
  captured: number;
  duplicate: boolean;
  requested_at: string;
  status: string;
  provider_refund_id: string | null;
  known_refunds?: Record<string, number>;
  mp_dispatch_claimed_at?: string | null;
};

export async function executeMercadoPagoRefund(row: MercadoPagoRefund, recoveryId?: string) {
  const { seller, payment, path, embedded } = await verifiedRefundPayment(row);
  const expectedRefund = row.provider_refund_id ?? recoveryId;
  if (row.provider_refund_id && recoveryId && row.provider_refund_id !== recoveryId) {
    throw new HttpError(409, 'provider_refund_mismatch');
  }
  let refund;
  if (expectedRefund) {
    if (!providerId(expectedRefund)) throw new HttpError(409, 'provider_refund_mismatch');
    const known = embedded?.filter((entry) => providerId(entry.id) === expectedRefund) ?? [];
    if (known.length > 1) throw new HttpError(409, 'refund_needs_reconciliation');
    refund = known[0] ?? await requestMercadoPago(seller.accessToken, path + '/' + expectedRefund);
  } else {
    const age = Date.now() - Date.parse(row.requested_at);
    // An approved payment may have earlier participant refunds. Dispatch only
    // after matching that provider history against the persisted requests.
    if (row.status !== 'requested' || !Number.isFinite(age) || age < 0 || age >= 15 * 60_000 ||
      payment.status !== 'approved' || !['accredited', 'partially_refunded'].includes(String(payment.status_detail))) {
      throw new HttpError(409, 'refund_needs_reconciliation');
    }
    const known = row.known_refunds ?? {};
    const refunds = embedded ?? await listMercadoPagoRefunds(seller.accessToken, row.payment_id);
    const ids = new Set<string>();
    let total = 0;
    for (const existing of refunds) {
      const id = providerId(existing.id);
      const amount = toMinor(existing.amount);
      if (!id || amount === null || ids.has(id) || known[id] !== amount ||
        existing.status !== 'approved' || providerId(existing.payment_id) !== row.payment_id) {
        throw new HttpError(409, 'refund_needs_reconciliation');
      }
      ids.add(id);
      total += amount;
    }
    if (ids.size !== Object.keys(known).length || total !== toMinor(payment.transaction_amount_refunded ?? 0) ||
      (payment.status_detail === 'partially_refunded' && total === 0) ||
      total + row.amount > row.captured) throw new HttpError(409, 'refund_needs_reconciliation');
    if (!row.duplicate && !await rpc<boolean>('actv_claim_mp_refund_dispatch', {
      p_request: row.id, p_attempt: row.attempt_id,
    })) throw new HttpError(409, 'refund_needs_reconciliation');
    refund = await submitMercadoPagoSandboxRefund(seller.accessToken, row.payment_id,
      row.duplicate ? {} : { amount: row.amount / 100 }, row.id);
  }
  const id = providerId(refund.id);
  if (!id || (expectedRefund && expectedRefund !== id) ||
    providerId(refund.payment_id) !== row.payment_id || toMinor(refund.amount) !== row.amount ||
    (refund.status !== 'approved' && refund.status !== 'pending' && refund.status !== 'in_process')) throw new HttpError(409, 'provider_refund_mismatch');
  if (recoveryId && !row.provider_refund_id) {
    const created = Date.parse(String(refund.date_created ?? ''));
    const requested = Date.parse(row.requested_at);
    if (!Number.isFinite(created) || !Number.isFinite(requested) || created < requested - 60_000 ||
      Boolean(row.known_refunds?.[id])) throw new HttpError(409, 'provider_refund_mismatch');
  }
  return rpc('actv_record_mp_scoped_refund', {
    p_request: row.id, p_attempt: row.attempt_id, p_refund: id,
    p_status: refund.status === 'approved' ? 'succeeded' : 'pending',
  });
}

async function verifiedRefundPayment(row: MercadoPagoRefund) {
  if (!providerId(row.payment_id) || !Number.isSafeInteger(row.amount) ||
    !Number.isSafeInteger(row.captured) || row.amount < 1 || row.amount > row.captured ||
    (row.duplicate && row.amount !== row.captured)) throw new HttpError(409, 'refund_unavailable');
  const seller = await connectedMercadoPago(null, row.order_id);
  if (!seller || seller.collectorId !== row.collector) throw new HttpError(409, 'mercadopago_seller_mismatch');
  const payment = await getMercadoPagoPayment(seller.accessToken, row.payment_id);
  if (payment.live_mode !== false || providerId(payment.collector_id) !== seller.collectorId ||
    payment.external_reference !== row.attempt_id || payment.currency_id !== 'MXN' ||
    toMinor(payment.transaction_amount) !== row.captured || payment.captured !== true ||
    !['credit_card', 'debit_card', 'prepaid_card'].includes(String(payment.payment_type_id))) {
    throw new HttpError(409, 'provider_capture_mismatch');
  }
  const path = '/v1/payments/' + row.payment_id + '/refunds';
  // The seller-scoped payment includes its refund history. Some sandbox
  // accounts cannot use the standalone list endpoint.
  const embedded = Array.isArray(payment.refunds)
    ? payment.refunds.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new HttpError(409, 'refund_needs_reconciliation');
      }
      return entry as Record<string, unknown>;
    }) : undefined;
  return {seller, payment, path, embedded};
}

// This action never submits a new refund. Matching amount and time is evidence
// for operator review, not enough to bind an unmatched provider movement.
export async function inspectMercadoPagoRefund(row: MercadoPagoRefund) {
  const { seller, embedded } = await verifiedRefundPayment(row);
  const refunds = embedded ?? await listMercadoPagoRefunds(seller.accessToken, row.payment_id);
  const requested = Date.parse(row.requested_at);
  const matches = refunds.flatMap(entry => {
    const id = providerId(entry.id);
    const amount = toMinor(entry.amount);
    const created = Date.parse(String(entry.date_created ?? ''));
    if (!id || providerId(entry.payment_id) !== row.payment_id || amount !== row.amount ||
      !['approved', 'pending', 'in_process'].includes(String(entry.status)) ||
      (row.provider_refund_id ? id !== row.provider_refund_id :
        Boolean(row.known_refunds?.[id]) || !Number.isFinite(requested) || !Number.isFinite(created) || created < requested - 60_000)) return [];
    return [{id, amount, status: entry.status, createdAt: Number.isFinite(created) ? new Date(created).toISOString() : null}];
  });
  return { matches, definitelyUnsubmitted: !row.duplicate && row.status === 'requested' &&
    row.mp_dispatch_claimed_at === null && !row.provider_refund_id,
    checkedAt: new Date().toISOString() };
}

export async function reconcileMercadoPagoKnownRefund() {
  const row = await rpc<MercadoPagoRefund | null>('actv_claim_mp_known_refund', {});
  if (!row) return null;
  if (!row.provider_refund_id) throw new HttpError(409, 'refund_needs_reconciliation');
  try {
    // Pass the identity explicitly, so a future change cannot turn this
    // scheduled lookup into the initial refund submission.
    await executeMercadoPagoRefund(row, row.provider_refund_id);
    return {failed: false};
  } catch (failure) {
    console.error(JSON.stringify({component: 'actv-mercadopago-refund-reconcile',
      code: failure instanceof HttpError ? failure.code : 'refund_lookup_unavailable', requestId: row.id}));
    return {failed: true};
  }
}
