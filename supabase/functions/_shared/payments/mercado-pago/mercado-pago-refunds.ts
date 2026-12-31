import { mpRpc as rpc } from './mercado-pago-mode.ts';
import { HttpError, liveMode } from '../../http.ts';
import { connectedMercadoPago } from './mercado-pago-oauth.ts';
import { MercadoPagoReadError, getMercadoPagoPayment, listMercadoPagoRefunds, providerId, requestMercadoPago, submitMercadoPagoRefund, toMinor } from './mercado-pago.ts';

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
  item_ids?: string[];
  known_refunds?: Record<string, number>;
  recovery_after?: string;
  mp_dispatch_claimed_at?: string | null;
};

type RefundReview = { operator: string; originalRequest: string; supportCase: string };

function inDispatchWindow(row: MercadoPagoRefund, createdAt: unknown) {
  const requested = Date.parse(row.requested_at);
  const claimed = row.duplicate ? requested : Date.parse(row.mp_dispatch_claimed_at ?? row.requested_at);
  const created = Date.parse(String(createdAt ?? ''));
  return Number.isFinite(requested) && Number.isFinite(created) && created >= Math.max(requested, claimed) - 60_000 &&
    created <= requested + 16 * 60_000 && created <= Date.now() + 60_000;
}

// Require the complete seller ledger before manually attributing a movement.
// A pending refund may be visible before it contributes to the approved total.
function consistentHistory(row: MercadoPagoRefund, payment: Record<string, unknown>, history: Record<string, unknown>[], candidate: string) {
  const prior = row.known_refunds ?? {};
  const seen = new Set<string>();
  let approved = 0;
  for (const entry of history) {
    const id = providerId(entry.id);
    const amount = toMinor(entry.amount);
    if (!id || seen.has(id) || amount === null || amount < 1 || providerId(entry.payment_id) !== row.payment_id ||
      (id === candidate ? !eligibleMovement(row, entry) : prior[id] !== amount || entry.status !== 'approved')) return false;
    seen.add(id);
    if (entry.status === 'approved') approved += amount;
  }
  if (!seen.has(candidate) || seen.size !== Object.keys(prior).length + 1 ||
    approved > row.captured || approved !== toMinor(payment.transaction_amount_refunded)) return false;
  if (approved === row.captured) return payment.status === 'refunded' && payment.status_detail === 'refunded';
  return payment.status === 'approved' && payment.status_detail === (approved ? 'partially_refunded' : 'accredited');
}

export async function executeMercadoPagoRefund(row: MercadoPagoRefund, recoveryId?: string, review?: RefundReview) {
  const unbound = Boolean(recoveryId && !row.provider_refund_id);
  if (unbound && (!review || review.originalRequest !== row.id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{5,79}$/.test(review.supportCase) ||
    (!row.duplicate && (!row.mp_dispatch_claimed_at || !row.item_ids?.length)))) {
    throw new HttpError(409, 'refund_needs_reconciliation');
  }
  const { seller, payment, path, embedded } = await verifiedRefundPayment(row);
  const expectedRefund = row.provider_refund_id ?? recoveryId;
  if (row.provider_refund_id && recoveryId && row.provider_refund_id !== recoveryId) {
    throw new HttpError(409, 'provider_refund_mismatch');
  }
  let refund;
  if (expectedRefund) {
    if (!providerId(expectedRefund)) throw new HttpError(409, 'provider_refund_mismatch');
    if (unbound) {
      // Amount and date only narrow the review. A second equally plausible
      // movement needs provider adjudication before item eligibility can change.
      const history = embedded ?? await listMercadoPagoRefunds(seller.accessToken, row.payment_id);
      const candidates = history.filter(entry => eligibleMovement(row, entry));
      if (candidates.length !== 1 || providerId(candidates[0].id) !== expectedRefund ||
        !consistentHistory(row, payment, history, expectedRefund)) {
        throw new HttpError(409, 'refund_needs_reconciliation');
      }
      refund = await requestMercadoPago(seller.accessToken, path + '/' + expectedRefund);
      if (refund.status !== candidates[0].status ||
        Date.parse(String(refund.date_created)) !== Date.parse(String(candidates[0].date_created)) ||
        (refund.external_reference != null && refund.external_reference !== row.id) ||
        (refund.live_mode != null && refund.live_mode !== liveMode()) ||
        (refund.currency_id != null && refund.currency_id !== 'MXN') ||
        (refund.collector_id != null && providerId(refund.collector_id) !== row.collector)) {
        throw new HttpError(409, 'provider_refund_mismatch');
      }
    } else {
      const history = embedded ?? await listMercadoPagoRefunds(seller.accessToken, row.payment_id);
      const movements = history.filter(entry => providerId(entry.id) === expectedRefund);
      if (movements.length !== 1 || !consistentHistory(row, payment, history, expectedRefund)) {
        throw new HttpError(409, 'refund_needs_reconciliation');
      }
      refund = movements[0];
    }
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
    refund = await submitMercadoPagoRefund(seller.accessToken, row.payment_id,
      row.duplicate ? {} : { amount: row.amount / 100 }, row.id);
  }
  const id = providerId(refund.id);
  if (!id || (expectedRefund && expectedRefund !== id) ||
    (refund.currency_id != null && refund.currency_id !== 'MXN') ||
    (refund.collector_id != null && providerId(refund.collector_id) !== row.collector) ||
    (refund.live_mode != null && refund.live_mode !== liveMode()) ||
    providerId(refund.payment_id) !== row.payment_id || toMinor(refund.amount) !== row.amount ||
    (refund.status !== 'approved' && refund.status !== 'pending' && refund.status !== 'in_process')) throw new HttpError(409, 'provider_refund_mismatch');
  if (unbound && review) {
    if (!eligibleMovement(row, refund)) throw new HttpError(409, 'provider_refund_mismatch');
    return rpc('actv_bind_mp_reviewed_refund', {
      p_operator: review.operator, p_order: row.order_id, p_request: row.id, p_attempt: row.attempt_id,
      p_payment: row.payment_id, p_refund: id, p_amount: row.amount, p_items: row.duplicate ? [] : row.item_ids,
      p_created: refund.date_created, p_case: review.supportCase,
      p_status: refund.status === 'approved' ? 'succeeded' : 'pending',
    });
  }
  return rpc(expectedRefund ? 'actv_record_mp_scoped_refund' : 'actv_record_mp_dispatch_result', {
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
  if (providerId(payment.id) !== row.payment_id || payment.live_mode !== liveMode() || providerId(payment.collector_id) !== seller.collectorId ||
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

function eligibleMovement(row: MercadoPagoRefund, entry: Record<string, unknown>) {
  const id = providerId(entry.id);
  return id !== null && providerId(entry.payment_id) === row.payment_id && toMinor(entry.amount) === row.amount &&
    ['approved','pending','in_process'].includes(String(entry.status)) &&
    (row.provider_refund_id ? id === row.provider_refund_id :
      !Object.hasOwn(row.known_refunds ?? {}, id) && inDispatchWindow(row, entry.date_created));
}

// A lost dispatch acknowledgment is not proof of failure. Ask the same seller
// for a second source when the payment has no matching refund. This supplemental
// GET cannot change candidates, bind an ID, or initiate another submission.
async function checkRefundList(row: MercadoPagoRefund, token: string) {
  try {
    const entries = await listMercadoPagoRefunds(token, row.payment_id);
    if (entries.some(entry => providerId(entry.payment_id) !== row.payment_id || !providerId(entry.id))) {
      return 'inconsistent';
    }
    if (entries.some(entry => eligibleMovement(row, entry))) return 'review';
    return entries.length === 0 ? 'empty' : 'no_match';
  } catch (error) {
    // A sandbox seller may have access to payment details only.
    if (!(error instanceof HttpError)) throw error;
    return 'unavailable';
  }
}

// This action never submits a new refund. Matching amount and time is evidence
// for operator review, not enough to bind an unmatched provider movement.
export async function inspectMercadoPagoRefund(row: MercadoPagoRefund) {
  const { seller, payment, embedded } = await verifiedRefundPayment(row);
  const refunds = embedded ?? await listMercadoPagoRefunds(seller.accessToken, row.payment_id);
  const matches = refunds.filter(entry => eligibleMovement(row, entry)).map(entry => {
    const created = Date.parse(String(entry.date_created ?? ''));
    return {id: providerId(entry.id), amount: row.amount, status: entry.status,
      createdAt: Number.isFinite(created) ? new Date(created).toISOString() : null};
  });
  const separateHistory = embedded && row.mp_dispatch_claimed_at && !row.provider_refund_id && !matches.length
    ? await checkRefundList(row, seller.accessToken) : null;
  return { matches, requestKey: row.id, boundReference: row.provider_refund_id,
    separateHistory, originalStatus: typeof payment.status==='string' && /^[a-z_]{1,32}$/.test(payment.status) ? payment.status : null,
    refundedMinor: toMinor(payment.transaction_amount_refunded),
    canReview: !row.provider_refund_id && matches.length === 1 && (row.duplicate || Boolean(row.mp_dispatch_claimed_at)) &&
      consistentHistory(row, payment, refunds, matches[0].id!),
    definitelyUnsubmitted: !row.duplicate && row.status === 'requested' &&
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
    if (failure instanceof MercadoPagoReadError && failure.retryAfterSeconds !== null && row.recovery_after) {
      await rpc('actv_defer_mp_refund_lookup', { p_request: row.id, p_refund: row.provider_refund_id,
        p_lease: row.recovery_after, p_wait: failure.retryAfterSeconds });
    }
    console.error(JSON.stringify({component: 'actv-mercadopago-refund-reconcile',
      providerRequestId: failure instanceof MercadoPagoReadError ? failure.providerRequestId : null,
      code: failure instanceof HttpError ? failure.code : 'refund_lookup_unavailable', requestId: row.id}));
    return {failed: true};
  }
}
