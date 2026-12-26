import { HttpError, rpc } from '../../http.ts';
import { searchMercadoPagoAttempt, verifyDirectPaymentBinding } from './mercado-pago-direct.ts';
import { connectedMercadoPago } from './mercado-pago-oauth.ts';
import { cancelMercadoPagoSandboxPayment, getMercadoPagoPayment, marketplaceFeeEvidence, providerId, toMinor } from './mercado-pago.ts';

type ReviewAttempt = {
  order_id: string; id: string; collector: string; amount: number; expected_fee: number;
  created_at: string; expires_at: string; order_state: string; state: string;
  payment_id: string | null; notice_payment_id: string | null; has_capture: boolean;
  notice_version: number; reference_recovery_payment_id: string | null;
  resolution_requested: boolean; resolution_status: string | null;
};

function safeCode(value: unknown) {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value) ? value : null;
}

async function readAttempt(actor: string, orderId: string, attemptId: string, originalPaymentId?: string) {
  const row = await rpc<ReviewAttempt | null>('actv_read_mp_attempt_for_review', {
    p_operator: actor, p_order: orderId, p_attempt: attemptId,
  });
  if (!row || row.order_id !== orderId || row.id !== attemptId || !providerId(row.collector) ||
    !Number.isSafeInteger(row.amount) || row.amount < 1) throw new HttpError(409, 'payment_needs_reconciliation');
  const seller = await connectedMercadoPago(null, orderId);
  if (!seller || seller.collectorId !== row.collector) throw new HttpError(409, 'mercadopago_seller_mismatch');
  if (originalPaymentId && ((row.payment_id && row.payment_id !== originalPaymentId) ||
    (row.notice_payment_id && row.notice_payment_id !== originalPaymentId) ||
    (row.reference_recovery_payment_id && row.reference_recovery_payment_id !== originalPaymentId))) {
    throw new HttpError(409, 'payment_needs_reconciliation');
  }
  const paymentId = originalPaymentId ?? row.payment_id ?? row.notice_payment_id ?? await searchMercadoPagoAttempt(seller.accessToken, row);
  return { row, seller, paymentId };
}

async function observedPayment(row: ReviewAttempt, accessToken: string, paymentId: string) {
  const payment = await getMercadoPagoPayment(accessToken, paymentId);
  const refunded = verifyDirectPaymentBinding(payment, {
    id: paymentId, collector: row.collector, attemptId: row.id, amount: row.amount, liveMode: false,
  });
  const fees = Array.isArray(payment.fee_details) ? payment.fee_details : null;
  const { fee, evidence: feeEvidence } = marketplaceFeeEvidence(payment);
  const providerRefunds = Array.isArray(payment.refunds) ? payment.refunds : null;
  const parsedRefunds = providerRefunds ? providerRefunds.flatMap(entry => {
    const id = providerId(entry?.id);
    const amount = toMinor(entry?.amount);
    const status = safeCode(entry?.status);
    if (!id || amount === null || !status || providerId(entry?.payment_id) !== paymentId) return [];
    return [{ id, amount, status }];
  }) : null;
  const refunds = parsedRefunds && providerRefunds && parsedRefunds.length === providerRefunds.length ? parsedRefunds : null;
  return { paymentId, status: safeCode(payment.status), statusDetail: safeCode(payment.status_detail),
    captured: typeof payment.captured === 'boolean' ? payment.captured : null, refunded, fee, feeEvidence,
    applicationFeePresent: payment.application_fee != null, feeDetailsPresent: fees !== null,
    feeTypes: fees ? [...new Set(fees.map(entry => safeCode(entry?.type)).filter(Boolean))] : null, refunds };
}

type Observation = Awaited<ReturnType<typeof observedPayment>>;

function captureConflict(observation: Observation) {
  return (['rejected','cancelled'].includes(observation.status ?? '') ||
    (observation.status === 'pending' && observation.statusDetail === 'pending_challenge')) &&
    (observation.captured !== false || observation.refunded !== 0);
}

function canResolve(row: ReviewAttempt, observation: Observation) {
  if (row.resolution_status != null ||
    (row.order_state === 'closed' && row.state === 'rejected' && !row.resolution_requested)) return false;
  return row.payment_id === observation.paymentId && !row.notice_payment_id && !row.has_capture &&
    ['pending', 'closed'].includes(row.order_state) && ['processing', 'action_required', 'rejected'].includes(row.state) &&
    Date.parse(row.expires_at) <= Date.now() && observation.captured === false && observation.refunded === 0 &&
    (['cancelled', 'rejected'].includes(observation.status ?? '') ||
      (observation.status === 'pending' && observation.statusDetail === 'pending_challenge'));
}

export async function inspectMercadoPagoAttempt(actor: string, orderId: string, attemptId: string, originalPaymentId?: string) {
  const { row, seller, paymentId } = await readAttempt(actor, orderId, attemptId, originalPaymentId);
  const observation = paymentId ? await observedPayment(row, seller.accessToken, paymentId) : null;
  return { matched: Boolean(observation), attemptState: row.state, orderState: row.order_state,
    expectedFee: row.expected_fee, observation, captureConflict: observation ? captureConflict(observation) : false, canResolve: observation ? canResolve(row, observation) : false,
    canQueueReference: Boolean(originalPaymentId && observation && !captureConflict(observation) && !row.payment_id && !row.notice_payment_id &&
      (!row.reference_recovery_payment_id || row.reference_recovery_payment_id === originalPaymentId) && ['processing','action_required'].includes(row.state)),
    resolutionStatus: row.resolution_status, checkedAt: new Date().toISOString() };
}

export async function queueVerifiedMercadoPagoReference(actor: string, orderId: string, attemptId: string, paymentId: string, reason: string) {
  const { row, seller } = await readAttempt(actor, orderId, attemptId, paymentId);
  const observed = await observedPayment(row, seller.accessToken, paymentId);
  if (captureConflict(observed)) throw new HttpError(409, 'payment_needs_reconciliation');
  if (!Number.isSafeInteger(row.notice_version) || row.notice_version < 0 || !await rpc<boolean>('actv_queue_mp_verified_reference', {
    p_operator: actor, p_order: orderId, p_attempt: attemptId, p_payment: paymentId,
    p_notice_version: row.notice_version, p_reason: reason,
  })) throw new HttpError(409, 'payment_needs_reconciliation');
  return { status: 'queued', paymentId };
}

export async function resolveExpiredMercadoPagoAttempt(actor: string, orderId: string, attemptId: string, reason: string) {
  const { row, seller, paymentId } = await readAttempt(actor, orderId, attemptId);
  if (!paymentId) throw new HttpError(409, 'payment_needs_reconciliation');
  let observation = await observedPayment(row, seller.accessToken, paymentId);
  // A completed resolution is an acknowledgement only, even if the seller
  // subsequently reports a challenge for the same provider ID.
  if (row.resolution_status != null) {
    if (!row.resolution_requested || row.order_state !== 'closed' || row.state !== 'rejected' ||
      row.payment_id !== paymentId || row.notice_payment_id || row.has_capture ||
      !['rejected','cancelled'].includes(row.resolution_status) || row.resolution_status !== observation.status ||
      observation.captured !== false || observation.refunded !== 0) throw new HttpError(409, 'payment_needs_reconciliation');
    return { status: 'closed', providerStatus: observation.status, paymentId };
  }
  if (!canResolve(row, observation)) throw new HttpError(409, 'payment_needs_reconciliation');
  const args = { p_operator: actor, p_order: orderId, p_attempt: attemptId };
  if (!await rpc<boolean>('actv_begin_mp_expired_attempt_resolution', { ...args, p_reason: reason })) {
    throw new HttpError(409, 'payment_needs_reconciliation');
  }
  if (observation.status === 'pending') {
    // A cancellation changes only this existing sandbox payment. Even when
    // the PUT response is lost, an authenticated GET must prove its result.
    try { await cancelMercadoPagoSandboxPayment(seller.accessToken, paymentId); }
    catch (error) { if (!(error instanceof HttpError)) throw error; }
    observation = await observedPayment(row, seller.accessToken, paymentId);
  }
  if (!canResolve(row, observation) || !['cancelled', 'rejected'].includes(observation.status ?? '')) {
    throw new HttpError(409, 'payment_needs_reconciliation');
  }
  if (!await rpc<boolean>('actv_finish_mp_expired_attempt_resolution', {
    ...args, p_payment: paymentId, p_status: observation.status,
  })) throw new HttpError(409, 'payment_needs_reconciliation');
  return { status: 'closed', providerStatus: observation.status, paymentId };
}
