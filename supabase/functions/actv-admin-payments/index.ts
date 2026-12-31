import { body, field, handler, HttpError, liveMode, operator, rpc, uuid } from '../_shared/http.ts';
import { syncSellerPayout } from '../_shared/payments/stripe/stripe-events.ts';
import { commissionEvidence, platformStatement, sandboxTraceEnabled } from '../_shared/payments/stripe/sandbox-trace.ts';
import { verifyAdminRefund } from '../_shared/payments/stripe/refund-recovery.ts';
import { executeParticipantRefund, type ParticipantRefund } from '../_shared/payments/participant-refunds.ts';
import { getMercadoPagoPayment, listMercadoPagoRefunds, providerId, submitMercadoPagoSandboxRefund, toMinor } from '../_shared/payments/mercado-pago/mercado-pago.ts';
import { connectedMercadoPago } from '../_shared/payments/mercado-pago/mercado-pago-oauth.ts';
import { executeMercadoPagoRefund, inspectMercadoPagoRefund, type MercadoPagoRefund } from '../_shared/payments/mercado-pago/mercado-pago-refunds.ts';
import { searchMercadoPagoAttempt } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';
import { inspectMercadoPagoAttempt, queueVerifiedMercadoPagoReference, resolveExpiredMercadoPagoAttempt } from '../_shared/payments/mercado-pago/mercado-pago-recovery.ts';
import { objectId, Stripe, stripeClient, stripeOptions } from '../_shared/payments/stripe/stripe.ts';

type RefundReason = 'requested_by_customer' | 'duplicate' | 'late_payment';
type AdminPayment = {
  id: string;
  channel: 'cash' | 'online' | 'terminal';
  state: string;
  provider?: string;
  late_capture?: boolean;
  mp_attempt?: string;
  mp_collector?: string;
  account_id: string | null;
  payment_id: string | null;
  charge_id: string | null;
  amount: number | null;
  currency: string | null;
  adjustments: { id: string; kind: string; amount: number; status: string; date: string }[];
  refund_request: {
    id: string;
    requested_at: string;
    requested_by: string | null;
    reason: RefundReason;
    refund_application_fee: boolean;
    provider_refund_id: string | null;
    status: string | null;
  } | null;
};
type CapturedPayment = AdminPayment & {
  account_id: string;
  payment_id: string;
  charge_id: string;
  amount: number;
};

function capturedByStripe(payment: AdminPayment): payment is CapturedPayment {
  return payment.channel !== 'cash' && /^acct_[a-zA-Z0-9]+$/.test(payment.account_id ?? '') &&
    /^pi_[a-zA-Z0-9]+$/.test(payment.payment_id ?? '') && /^ch_[a-zA-Z0-9]+$/.test(payment.charge_id ?? '') &&
    payment.currency === 'mxn' && Number.isSafeInteger(payment.amount) && (payment.amount ?? 0) > 0;
}

function getPayment(operatorId: string, mode: boolean, order: string) {
  return rpc<AdminPayment | null>('actv_admin_payment', {
    p_operator: operatorId,
    p_live_mode: mode,
    p_order: order,
  });
}

async function getCharge(stripe: Stripe, payment: CapturedPayment, mode: boolean) {
  const charge = await stripe.charges.retrieve(payment.charge_id, {}, stripeOptions(payment.account_id));
  if (
    charge.id !== payment.charge_id || charge.livemode !== mode ||
    objectId(charge.payment_intent) !== payment.payment_id ||
    charge.currency !== payment.currency || charge.amount_captured !== payment.amount ||
    !charge.paid || !charge.captured ||
    charge.payment_method_details?.type !== (payment.channel === 'terminal' ? 'card_present' : 'card')
  ) throw new HttpError(409, 'provider_capture_mismatch');
  return charge;
}

function allowRefund(payment: CapturedPayment, charge: Stripe.Charge) {
  return (payment.state === 'issued' || (payment.state === 'review' && payment.late_capture)) && charge.amount_refunded === 0 && !charge.refunded && !charge.disputed &&
    !payment.adjustments.some((row) =>
      row.kind === 'refund' && ['pending', 'requires_action', 'succeeded'].includes(row.status)
    );
}

async function providerDetails(payment: AdminPayment, mode: boolean) {
  if (payment.provider === 'mercadopago') {
    if (mode || !payment.late_capture || !payment.mp_attempt ||
      (payment.state !== 'review' && !payment.refund_request)) return null;
    const verified = await getCapturedMercadoPago(payment);
    return {
      type: 'card', brand: verified.payment.payment_method_id ?? null, last4: null,
      country: null, funding: null, wallet: null, stripeFees: null,
      organizerNet: null, balanceCurrency: null, commission: null,
      canRefund: payment.state === 'review' && isMercadoPagoRefundable(verified.payment),
    };
  }
  if (!capturedByStripe(payment)) return null;
  const stripe = stripeClient();
  const charge = await getCharge(stripe, payment, mode);
  const method = charge.payment_method_details;
  const card = method?.card ?? method?.card_present;
  const place = method?.card_present;
  const balanceId = objectId(charge.balance_transaction);
  const balance = balanceId
    ? await stripe.balanceTransactions.retrieve(balanceId, {}, stripeOptions(payment.account_id))
    : null;
  return {
    type: method?.type ?? null,
    brand: card?.brand ?? null,
    last4: card?.last4 ?? null,
    country: card?.country ?? null,
    funding: card?.funding ?? null,
    wallet: method?.card?.wallet?.type ?? place?.wallet?.type ?? null,
    stripeFees: balance?.fee_details?.filter(({ type }) => type === 'stripe_fee' || type === 'tax')
      .reduce((sum, fee) => sum + fee.amount, 0) ?? null,
    organizerNet: balance?.net ?? null,
    balanceCurrency: balance?.currency ?? null,
    commission: charge.application_fee_amount,
    canRefund: allowRefund(payment, charge),
  };
}

async function refund(
  operatorId: string,
  mode: boolean,
  original: AdminPayment,
  reason: RefundReason,
  refundCommission: boolean,
) {
  if (!capturedByStripe(original)) throw new HttpError(409, 'refund_unavailable');
  const stripe = stripeClient();
  const options = stripeOptions(original.account_id);
  const charge = await getCharge(stripe, original, mode);
  const providerRefunds = await stripe.refunds.list({ charge: charge.id, limit: 100 }, options);
  const unresolved = providerRefunds.data.some(({ status }) =>
    status === 'pending' || status === 'requires_action' || status === 'succeeded'
  );
  if (
    !original.refund_request && (!allowRefund(original, charge) || unresolved || providerRefunds.has_more)
  ) {
    throw new HttpError(409, 'refund_unavailable');
  }
  const payment = await rpc<AdminPayment>('actv_admin_begin_refund', {
    p_operator: operatorId,
    p_live_mode: mode,
    p_order: original.id,
    p_reason: reason,
    p_refund_application_fee: refundCommission,
  });
  const pending = payment.refund_request;
  if (!pending || !capturedByStripe(payment) || payment.charge_id !== charge.id) {
    throw new HttpError(409, 'refund_unavailable');
  }

  let result = pending.provider_refund_id
    ? await stripe.refunds.retrieve(pending.provider_refund_id, {}, options)
    : providerRefunds.data.find(({ metadata }) => metadata?.actv_refund_request_id === pending.id);
  if (!result) {
    // Stripe can evict API v1 idempotency keys after 24 hours.
    const age = Date.now() - Date.parse(pending.requested_at);
    if (
      !Number.isFinite(age) || age < 0 || age >= 23 * 60 * 60 * 1000 ||
      !allowRefund(payment, charge) || unresolved || providerRefunds.has_more
    ) throw new HttpError(409, 'refund_needs_reconciliation');
    result = await stripe.refunds.create({
      charge: charge.id,
      amount: payment.amount,
      reason: pending.reason === 'late_payment' ? undefined : pending.reason,
      refund_application_fee: pending.refund_application_fee,
      metadata: { actv_refund_request_id: pending.id },
    }, stripeOptions(payment.account_id, `actv-full-refund-${pending.id}`));
  }
  const status = verifyAdminRefund(
    result,
    {
      chargeId: charge.id,
      paymentId: payment.payment_id,
      amount: payment.amount,
    },
    mode,
    pending.id,
  );

  const currentStatus = await rpc<string>('actv_admin_finalize_refund', {
    p_operator: operatorId,
    p_live_mode: mode,
    p_order: payment.id,
    p_request: pending.id,
    p_refund: result.id,
    p_status: status,
  });
  return { id: result.id, status: currentStatus, amount: result.amount };
}

async function getCapturedMercadoPago(original: AdminPayment) {
  const id = providerId(original.payment_id);
  if (!id || !original.mp_attempt || !original.mp_collector || original.channel !== 'online' ||
    original.currency !== 'mxn' || !original.amount || !Number.isSafeInteger(original.amount) || original.amount < 1) {
    throw new HttpError(409, 'refund_unavailable');
  }
  const seller = await connectedMercadoPago(null, original.id);
  if (!seller || seller.collectorId !== original.mp_collector) throw new HttpError(409, 'mercadopago_seller_mismatch');
  const payment = await getMercadoPagoPayment(seller.accessToken, id);
  if (payment.live_mode !== false || providerId(payment.collector_id) !== seller.collectorId ||
    payment.external_reference !== original.mp_attempt || payment.currency_id !== 'MXN' ||
    toMinor(payment.transaction_amount) !== original.amount || payment.captured !== true ||
    !['credit_card', 'debit_card', 'prepaid_card'].includes(String(payment.payment_type_id))) {
    throw new HttpError(409, 'provider_capture_mismatch');
  }
  return { id, accessToken: seller.accessToken, payment };
}

function isMercadoPagoRefundable(payment: Awaited<ReturnType<typeof getMercadoPagoPayment>>) {
  return payment.status === 'approved' && payment.status_detail === 'accredited' &&
    toMinor(payment.transaction_amount_refunded ?? 0) === 0;
}

async function refundMercadoPago(actor: string, mode: boolean, original: AdminPayment, reason: RefundReason, commission: boolean) {
  if (mode || !original.late_capture || reason !== 'late_payment' || commission ||
    (original.state !== 'review' && !original.refund_request)) throw new HttpError(409, 'refund_unavailable');
  const { id, accessToken, payment } = await getCapturedMercadoPago(original);
  const embedded = payment.refunds;
  const existing = Array.isArray(embedded) && embedded.every(item => item && typeof item === 'object' && !Array.isArray(item))
    ? embedded as Record<string, unknown>[]
    : await listMercadoPagoRefunds(accessToken, id);
  if (!original.refund_request && (existing.length || !isMercadoPagoRefundable(payment))) {
    throw new HttpError(409, 'refund_unavailable');
  }
  const row = await rpc<AdminPayment>('actv_admin_begin_refund', {
    p_operator: actor, p_live_mode: mode, p_order: original.id, p_reason: reason, p_refund_application_fee: false,
  });
  const request = row.refund_request;
  if (!request || row.payment_id !== id || row.amount !== original.amount) throw new HttpError(409, 'refund_unavailable');

  if (existing.length > 1) throw new HttpError(409, 'refund_needs_reconciliation');
  let result = existing[0];
  if (!result) {
    // Retry only the original operation using the same key. Old requests require read-only reconciliation.
    const age = Date.now() - Date.parse(request.requested_at);
    if (request.provider_refund_id || !isMercadoPagoRefundable(payment) ||
      !Number.isFinite(age) || age < 0 || age >= 15 * 60 * 1000) {
      throw new HttpError(409, 'refund_needs_reconciliation');
    }
    result = await submitMercadoPagoSandboxRefund(accessToken, id, {}, request.id);
  }
  const refundId = providerId(result.id);
  if (!refundId || providerId(result.payment_id) !== id || toMinor(result.amount) !== row.amount ||
    (request.provider_refund_id && request.provider_refund_id !== refundId) ||
    (result.status !== 'approved' && result.status !== 'pending')) {
    throw new HttpError(409, 'provider_refund_mismatch');
  }
  const status = await rpc<string>('actv_admin_record_mp_refund', {
    p_operator: actor, p_order: row.id, p_request: request.id, p_refund: refundId,
    p_payment: id, p_status: result.status === 'approved' ? 'succeeded' : 'pending',
  });
  return { id: refundId, status, amount: row.amount };
}

export const adminPaymentsHandler = handler('actv-admin-payments', async (request) => {
  const actor = await operator(request);
  const mode = liveMode();
  const input = await body(request);
  if (input.action === 'stripe-race-trace' || input.action === 'inspect-stripe-commission' ||
    input.action === 'refresh-stripe-payout' || input.action === 'refresh-stripe-platform-payout' ||
    input.action === 'match-stripe-platform-deposit') {
    if (mode || !sandboxTraceEnabled()) throw new HttpError(403, 'sandbox_trace_only');
    if (input.action === 'stripe-race-trace') {
      return await rpc('actv_sandbox_race_trace', { p_operator: actor, p_event_id: uuid(input.eventId) });
    }
    if (input.action === 'refresh-stripe-platform-payout' || input.action === 'match-stripe-platform-deposit') {
      const race = { p_operator: actor, p_event_id: uuid(input.eventId) };
      await rpc('actv_sandbox_race_trace', race);
      const payout = field(input.payoutId, 120);
      if (!/^po_[A-Za-z0-9]+$/.test(payout)) throw new HttpError(400, 'invalid_request');
      if (input.action === 'refresh-stripe-platform-payout') {
        const statement = await platformStatement(stripeClient(), payout);
        await rpc('actv_sandbox_platform_statement', { p_operator: actor, p_statement: statement });
      } else {
        if (typeof input.amount !== 'number' || !Number.isSafeInteger(input.amount) || input.amount <= 0) {
          throw new HttpError(400, 'invalid_request');
        }
        await rpc('actv_sandbox_platform_deposit', {
          p_operator: actor, p_payout: payout, p_reference: field(input.reference, 120), p_amount: input.amount,
        });
      }
      return await rpc('actv_sandbox_race_trace', race);
    }
    // Never accept seller, charge, return amounts or fee IDs from the caller.
    const id = uuid(input.orderId);
    const payment = await getPayment(actor, false, id);
    if (!payment || payment.provider !== 'stripe' || !capturedByStripe(payment) || payment.id !== id) {
      throw new HttpError(409, 'stripe_capture_required');
    }
    const stripe = stripeClient();
    if (input.action === 'refresh-stripe-payout') {
      const payout = field(input.payoutId, 120);
      if (!/^po_[A-Za-z0-9]+$/.test(payout)) throw new HttpError(400, 'invalid_request');
      return { imported: await syncSellerPayout(stripe, payment.account_id, payout, true) };
    }
    const charge = await getCharge(stripe, payment, false);
    const proof = await commissionEvidence(stripe, payment.account_id, charge);
    await rpc('actv_sandbox_save_commission', { p_operator: actor, p_order: id, p_proof: proof });
    return { orderId: id, observed: proof.amount, returned: proof.refunded, currency: proof.currency };
  }
  if (input.action === 'find') {
    const offset = input.offset ?? 0;
    if ([input.orderId, input.reference, input.eventId].filter((value) => value != null).length !== 1 ||
      typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000 ||
      (input.eventId == null && (offset !== 0 || input.state != null))) throw new HttpError(400, 'invalid_request');
    const result = await rpc<Record<string, unknown>>('actv_find_admin_payment', {
      p_operator: actor,
      p_live_mode: mode,
      p_reference: input.reference == null ? null : field(input.reference, 120),
      p_order: input.orderId == null ? null : uuid(input.orderId),
      p_event: input.eventId == null ? null : uuid(input.eventId),
      p_state: field(input.state, 12, false) || null,
      p_offset: offset,
    });
    return { ...result, liveMode: mode };
  }
  if (input.action === 'resolve-mp-payer-rejection') {
    if (mode || input.confirmed !== true) throw new HttpError(400, 'invalid_request');
    const orderId = uuid(input.orderId);
    const attemptId = uuid(input.attemptId);
    const reason = field(input.reason, 500);
    const row = await rpc<{ collector: string; created_at: string } | null>('actv_read_mp_payer_rejection', {
      p_operator: actor, p_order: orderId, p_attempt: attemptId,
    });
    if (!row) throw new HttpError(409, 'payment_needs_reconciliation');
    const seller = await connectedMercadoPago(null, orderId);
    if (!seller || seller.collectorId !== row.collector) throw new HttpError(409, 'mercadopago_seller_mismatch');
    if (await searchMercadoPagoAttempt(seller.accessToken, { id: attemptId, created_at: row.created_at })) {
      throw new HttpError(409, 'payment_needs_reconciliation');
    }
    const resolved = await rpc<boolean>('actv_resolve_mp_payer_rejection', {
      p_operator: actor, p_order: orderId, p_attempt: attemptId, p_reason: reason,
    });
    if (!resolved) throw new HttpError(409, 'payment_needs_reconciliation');
    return { status: 'closed' };
  }
  if (input.action === 'inspect-mp-attempt') {
    if (mode) throw new HttpError(400, 'invalid_request');
    const reference = input.paymentId == null ? undefined : providerId(field(input.paymentId, 19));
    if (reference === null) throw new HttpError(400, 'invalid_request');
    return inspectMercadoPagoAttempt(actor, uuid(input.orderId), uuid(input.attemptId), reference);
  }
  if (input.action === 'queue-mp-original-reference') {
    const reference = providerId(field(input.paymentId, 19));
    if (mode || input.confirmed !== true || !reference) throw new HttpError(400, 'invalid_request');
    return queueVerifiedMercadoPagoReference(actor, uuid(input.orderId), uuid(input.attemptId), reference, field(input.reason, 500));
  }
  if (input.action === 'resolve-expired-mp-attempt') {
    if (mode || input.confirmed !== true) throw new HttpError(400, 'invalid_request');
    return resolveExpiredMercadoPagoAttempt(actor, uuid(input.orderId), uuid(input.attemptId), field(input.reason, 500));
  }
  if (input.action === 'inspect-mp-refund') {
    if (mode || (input.requestId == null) === (input.attemptId == null)) throw new HttpError(400, 'invalid_request');
    const row = await rpc<MercadoPagoRefund>('actv_read_mp_refund_recovery', {
      p_operator: actor, p_order: uuid(input.orderId),
      p_request: input.requestId == null ? null : uuid(input.requestId),
      p_duplicate: input.attemptId == null ? null : uuid(input.attemptId),
    });
    return inspectMercadoPagoRefund(row);
  }
  if (input.action === 'cancel-unsubmitted-mp-refund') {
    if (mode || input.confirmed !== true) throw new HttpError(400, 'invalid_request');
    const canceled = await rpc<boolean>('actv_cancel_unsubmitted_mp_refund', {
      p_operator: actor, p_order: uuid(input.orderId), p_request: uuid(input.requestId),
      p_reason: field(input.reason, 500),
    });
    if (!canceled) throw new HttpError(409, 'refund_needs_reconciliation');
    return { status: 'canceled' };
  }
  if (input.action === 'reconcile-mp-refund') {
    const refundId = field(input.providerRefundId, 19);
    if (mode || !providerId(refundId) || (input.requestId == null) === (input.attemptId == null)) {
      throw new HttpError(400, 'invalid_request');
    }
    const row = await rpc<MercadoPagoRefund>('actv_read_mp_refund_recovery', {
      p_operator: actor, p_order: uuid(input.orderId),
      p_request: input.requestId == null ? null : uuid(input.requestId),
      p_duplicate: input.attemptId == null ? null : uuid(input.attemptId),
    });
    if (row.provider_refund_id) return executeMercadoPagoRefund(row, refundId);
    if (input.confirmed !== true) throw new HttpError(400, 'invalid_request');
    return executeMercadoPagoRefund(row, refundId, {
      operator: actor, originalRequest: uuid(input.originalRequest), supportCase: field(input.supportCase, 80),
    });
  }
  if (input.action === 'refund-mp-duplicate') {
    if (mode || input.confirmed !== true) throw new HttpError(400, 'invalid_request');
    const row = await rpc<MercadoPagoRefund>('actv_begin_mp_scoped_refund', {
      p_operator: actor, p_order: uuid(input.orderId), p_request: null,
      p_items: null, p_reason: null, p_scoped: null, p_duplicate: uuid(input.attemptId),
    });
    return executeMercadoPagoRefund(row);
  }
  if (input.action === 'participant-refund') {
    if (input.confirmed !== true || !Array.isArray(input.itemIds) || input.itemIds.length < 1 || input.itemIds.length > 20 ||
      typeof input.refundCommission !== 'boolean' || typeof input.participantScoped !== 'boolean') throw new HttpError(400, 'invalid_request');
    if (input.provider === 'mercadopago') {
      if (mode || input.refundCommission) throw new HttpError(400, 'invalid_request');
      const row = await rpc<MercadoPagoRefund>('actv_begin_mp_scoped_refund', {
        p_operator: actor, p_order: uuid(input.orderId), p_request: uuid(input.requestId),
        p_items: input.itemIds.map((id) => uuid(id)), p_reason: field(input.reason, 500),
        p_scoped: input.participantScoped, p_duplicate: null,
      });
      return executeMercadoPagoRefund(row);
    }
    const row = await rpc<ParticipantRefund>('actv_begin_participant_refund', {
      p_operator: actor, p_live_mode: mode, p_order: uuid(input.orderId), p_request: uuid(input.requestId),
      p_items: input.itemIds.map((id) => uuid(id)), p_reason: field(input.reason, 500),
      p_refund_application_fee: input.refundCommission, p_participant_scoped: input.participantScoped,
    });
    return await executeParticipantRefund(stripeClient(), row, mode);
  }
  if (input.action === 'list' || input.action === 'outflows') {
    const from = field(input.from, 10);
    const to = field(input.to, 10);
    const offset = input.offset ?? 0;
    if (
      !validDate(from) || !validDate(to) ||
      typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 100_000
    ) throw new HttpError(400, 'invalid_request');
    const page = {
      p_operator: actor,
      p_live_mode: mode,
      p_from: from,
      p_to: to,
      p_offset: offset,
    };
    const result = input.action === 'outflows'
      ? await rpc<Record<string, unknown>>('actv_list_admin_outflows', page)
      : await rpc<Record<string, unknown>>('actv_list_admin_payments', {
        ...page,
        p_channel: field(input.channel, 12, false) || null,
        p_state: field(input.state, 12, false) || null,
        p_search: field(input.search, 120, false),
      });
    return { ...result, liveMode: mode };
  }
  if (input.action !== 'detail' && input.action !== 'refund') throw new HttpError(400, 'invalid_action');
  const payment = await getPayment(actor, mode, uuid(input.orderId));
  if (!payment) throw new HttpError(404, 'record_not_found');
  if (input.action === 'refund') {
    if (
      (input.reason !== 'requested_by_customer' && input.reason !== 'duplicate' && input.reason !== 'late_payment') ||
      typeof input.refundCommission !== 'boolean' || input.confirmed !== true
    ) throw new HttpError(400, 'invalid_request');
    if (payment.provider === 'mercadopago') {
      return await refundMercadoPago(actor, mode, payment, input.reason, input.refundCommission);
    }
    return await refund(actor, mode, payment, input.reason, input.refundCommission);
  }
  let provider: Awaited<ReturnType<typeof providerDetails>> = null;
  let providerUnavailable = false;
  const mercadoPagoReconciliation = payment.provider === 'mercadopago'
    ? await rpc('actv_admin_mp_reconciliation', { p_operator: actor, p_live_mode: mode, p_order: payment.id })
    : undefined;
  try {
    provider = await providerDetails(payment, mode);
  } catch (failure) {
    providerUnavailable = true;
    console.error(JSON.stringify({ component: 'actv-admin-payments-detail', code: failure instanceof HttpError ? failure.code : 'provider_unavailable' }));
  }
  return {
    channel: payment.channel,
    amount: payment.amount,
    refundRequest: payment.refund_request,
    lateCapture: payment.late_capture,
    adjustments: payment.adjustments,
    provider,
    providerUnavailable,
    mercadoPagoReconciliation,
  };
}, true);

function validDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(value + 'T');
}

export default { fetch: adminPaymentsHandler };
