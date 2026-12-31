import { mpRpc, servicingMode } from './mercado-pago-mode.ts';
import { paymentDecision } from './mercado-pago-decision.ts';
import { field, HttpError, liveMode, raceRpc, rpc } from '../../http.ts';
import { MercadoPagoReadError, getMercadoPagoPayment, marketplaceFeeEvidence, providerId, requestMercadoPago, submitMercadoPagoSandboxPayment, toMinor, verifyMercadoPagoTestSeller } from './mercado-pago.ts';
import { checkoutReservationFailure, type Order } from '../../registration/orders.ts';
import { connectedMercadoPago } from './mercado-pago-oauth.ts';

type DirectOrder = Order & { mercadopago_direct: true };
type Attempt = {
  id: string;
  created_at: string;
  payment_id: string | null;
  notice_payment_id: string | null;
  notice_version: number;
  checked_at?: string;
  challenge_url?: string;
  challenge_request?: string;
  send?: boolean;
};

export function mercadoPagoWebhookConfig() {
  const mode = servicingMode();
  const prefix = mode ? 'ACTV_MP_LIVE_' : 'ACTV_MP_TEST_';
  const webhookSecret = Deno.env.get(prefix + 'WEBHOOK_SECRET');
  if (mode && (!webhookSecret || webhookSecret.length < 32 || webhookSecret === Deno.env.get('ACTV_MP_TEST_WEBHOOK_SECRET'))) return;
  const webhookUrl = URL.parse(Deno.env.get(prefix + 'WEBHOOK_URL') ?? '');
  const backend = URL.parse(Deno.env.get('SUPABASE_URL') ?? '');
  if (!webhookSecret || !webhookUrl ||
    webhookUrl.protocol !== 'https:' || webhookUrl.username || webhookUrl.password || webhookUrl.hash ||
    webhookUrl.search || webhookUrl.origin !== backend?.origin ||
    webhookUrl.pathname !== '/functions/v1/actv-mercadopago-webhook') return;
  return { webhookSecret, webhookUrl };
}

export function mercadoPagoDirectConfig() {
  if (liveMode()) return;
  // The global seller exists for local fixtures. A hosted project must use
  // organizer-linked OAuth even if old global sandbox credentials are present.
  const host = URL.parse(Deno.env.get('SUPABASE_URL') ?? '')?.hostname;
  if (!host || (!['localhost', '127.0.0.1'].includes(host) && !host.endsWith('.invalid'))) return;
  const webhook = mercadoPagoWebhookConfig();
  const publicKey = Deno.env.get('ACTV_MP_DIRECT_TEST_PUBLIC_KEY')?.trim();
  const accessToken = Deno.env.get('ACTV_MP_TEST_SELLER_TOKEN')?.trim();
  const collectorId = providerId(Deno.env.get('ACTV_MP_TEST_COLLECTOR_ID'));
  if (!webhook || !publicKey || !accessToken || !collectorId) return;
  return { ...webhook, publicKey, accessToken, collectorId };
}

async function settings(eventId?: string, order?: Order) {
  const webhook = mercadoPagoWebhookConfig();
  const oauthEnabled = liveMode() || !!Deno.env.get('ACTV_MP_OAUTH_CLIENT_ID');
  const connected = oauthEnabled && webhook ? await connectedMercadoPago(eventId ?? null, order?.order_id ?? null) : null;
  const config = connected && webhook ? { ...connected, ...webhook } : oauthEnabled ? undefined : mercadoPagoDirectConfig();
  if (!config) throw new HttpError(503, 'mercadopago_not_available');
  if (order && (order.provider !== 'mercadopago' || order.live_mode !== liveMode() || order.channel !== 'online' ||
    order.currency !== 'mxn' || order.mercadopago_collector_id !== config.collectorId)) {
    throw new HttpError(409, 'mercadopago_order_mismatch');
  }
  return config;
}

export async function reserveMercadoPagoDirect(eventId: string, requestId: string, items: unknown[], email: string) {
  if (liveMode()) throw new HttpError(409, 'mercadopago_sandbox_only');
  const config = await settings(eventId);
  await verifyMercadoPagoTestSeller(config.accessToken, config.collectorId);
  return raceRpc<DirectOrder>(eventId, 'reserve', 'actv_reserve_mp_direct', {
    p_event_id: eventId, p_request_id: requestId, p_items: items, p_buyer_email: email,
    p_collector_id: config.collectorId, p_live_mode: false,
  }, checkoutReservationFailure);
}

export function recoverMercadoPagoDirect(eventId: string, requestId: string) {
  return rpc<DirectOrder | null>('actv_recover_mp_direct', {
    p_event_id: eventId, p_request_id: requestId, p_live_mode: liveMode(),
  });
}

export function readMercadoPagoDirect(orderId: string, orderToken: string) {
  return rpc<DirectOrder | null>('actv_mp_direct_status', { p_order_id: orderId, p_status_token: orderToken });
}

export async function mercadoPagoAvailableForEvent(eventId: string) {
  if (liveMode()) return false;
  let config;
  try { config = await settings(eventId); } catch { return false; }
  return await rpc<boolean>('actv_mp_direct_available', {
    p_event_id: eventId, p_collector_id: config.collectorId, p_live_mode: false,
  });
}

export function closeMercadoPagoDirect(order: DirectOrder) {
  return rpc<DirectOrder>('actv_close_mp_direct', { p_order_id: order.order_id });
}

export type MercadoPagoChallenge = { url: string; creq: string };

export async function searchMercadoPagoAttempt(accessToken: string, attempt: { id: string; created_at: string }) {
  const created = Date.parse(attempt.created_at);
  if (!Number.isFinite(created) || created > Date.now()) {
    throw new HttpError(409, 'mercadopago_attempt_date_invalid');
  }
  const earliest = new Date();
  earliest.setUTCFullYear(earliest.getUTCFullYear() - 1);
  if (created < earliest.getTime()) throw new HttpError(409, 'mercadopago_search_history_expired');
  // Include the original attempt even when the default 30-day history has
  // elapsed. The preceding day accommodates provider clock skew.
  const query = new URLSearchParams({ external_reference: attempt.id, limit: '2', range: 'date_created',
    begin_date: new Date(Math.max(created - 86_400_000, earliest.getTime())).toISOString(), end_date: 'NOW' });
  const search = await requestMercadoPago(accessToken, `/v1/payments/search?${query}`);
  const results = search.results;
  const paging = search.paging as Record<string, unknown> | undefined;
  const total = paging?.total;
  if (!Array.isArray(results) || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0 || paging?.offset !== 0) {
    throw new HttpError(503, 'mercadopago_search_invalid');
  }
  if (results.length > 1 || total > 1) throw new HttpError(409, 'mercadopago_multiple_payments');
  const paymentId = providerId(results[0]?.id);
  if (results.length !== total || (total === 1 && !paymentId)) {
    throw new HttpError(503, 'mercadopago_search_invalid');
  }
  return paymentId;
}

export function verifyDirectPaymentBinding(payment: Awaited<ReturnType<typeof getMercadoPagoPayment>>, binding: {
  id: string; collector: string; attemptId: string; amount: number; liveMode: boolean;
}) {
  if (providerId(payment.id) !== binding.id || providerId(payment.collector_id) !== binding.collector ||
    payment.live_mode !== binding.liveMode || payment.external_reference !== binding.attemptId ||
    payment.currency_id !== 'MXN' || toMinor(payment.transaction_amount) !== binding.amount || payment.installments !== 1 ||
    !['credit_card', 'debit_card', 'prepaid_card'].includes(String(payment.payment_type_id))) {
    throw new HttpError(409, 'mercadopago_payment_mismatch');
  }
  const refunded = toMinor(payment.transaction_amount_refunded ?? 0);
  if (refunded === null || refunded > binding.amount || (payment.status === 'refunded' && refunded !== binding.amount)) {
    throw new HttpError(409, 'mercadopago_refund_mismatch');
  }
  return refunded;
}

async function syncAttempt(order: DirectOrder, attempt: Attempt) {
  const config = await settings(undefined, order);
  const paymentId = attempt.payment_id ?? attempt.notice_payment_id ?? await searchMercadoPagoAttempt(config.accessToken, attempt);
  if (!paymentId) return { order, challenge: undefined, unmatched: true };
  const payment = await getMercadoPagoPayment(config.accessToken, paymentId);
  const reference = payment.external_reference;
  if (!attempt.payment_id && attempt.notice_payment_id === paymentId && providerId(payment.collector_id) !== null &&
    payment.live_mode === order.live_mode && typeof reference === 'string' && reference.trim().length > 0 &&
    reference === reference.trim() && reference !== attempt.id) {
    await mpRpc('actv_mp_confirm_foreign_notice', { p_attempt_id: attempt.id, p_payment_id: paymentId,
      p_notice_version: attempt.notice_version });
    return { order, challenge: undefined };
  }
  const refunded = verifyDirectPaymentBinding(payment, { id: paymentId, collector: config.collectorId,
    attemptId: attempt.id, amount: order.amount, liveMode: order.live_mode });
  const { state, conflict } = paymentDecision({
    status: payment.status, statusDetail: payment.status_detail, captured: payment.captured, refunded,
  });
  if (conflict) throw new HttpError(409, 'mercadopago_capture_mismatch');
  const { fee, evidence } = marketplaceFeeEvidence(payment);
  // Fee evidence must never suppress a verified reversal or dispute hold.
  if (evidence === 'conflict' && !['reversed','disputed'].includes(state)) {
    throw new HttpError(409, 'mercadopago_fee_mismatch');
  }
  const current = await raceRpc<DirectOrder>(order.event_id, 'confirm',
    order.live_mode ? 'actv_apply_mp_direct_mode' : 'actv_apply_mp_direct', {
    ...(order.live_mode && { p_live_mode: true }),
    p_attempt_id: attempt.id, p_payment_id: paymentId, p_state: state,
    p_refunded: refunded, p_fee: fee, p_notice_version: attempt.notice_version,
  });
  if (state === 'captured' && current.mercadopago_payment_id !== paymentId) {
    console.warn(JSON.stringify({ component: 'actv-mercadopago-direct', code: 'extra_capture_requires_review',
      orderId: order.order_id, attemptId: attempt.id }));
  }
  if (state === 'captured' && fee !== order.application_fee_amount && (order.application_fee_amount !== 0 || fee !== null)) {
    console.warn(JSON.stringify({ component: 'actv-mercadopago-direct', code: 'commission_needs_reconciliation',
      orderId: order.order_id }));
  }
  return { order: current, challenge: state === 'action_required' ? readChallenge(payment.three_ds_info) ??
    readChallenge({ external_resource_url: attempt.challenge_url, creq: attempt.challenge_request }) : undefined };
}

function readChallenge(value: unknown): MercadoPagoChallenge | undefined {
  if (!value || typeof value !== 'object') return;
  const info = value as Record<string, unknown>;
  const url = typeof info.external_resource_url === 'string' ? URL.parse(info.external_resource_url) : null;
  if (!url || url.protocol !== 'https:' || url.href.length > 2048 || url.username || url.password || typeof info.creq !== 'string' ||
    !/^[A-Za-z0-9_+/=-]{1,8000}$/.test(info.creq)) return;
  return { url: url.href, creq: info.creq };
}

export async function submitMercadoPagoDirect(order: DirectOrder, input: Record<string, unknown>) {
  if (liveMode() || order.live_mode) throw new HttpError(409, 'mercadopago_sandbox_only');
  const config = await settings(undefined, order);
  const token = field(input.cardToken, 256);
  const method = field(input.method, 40);
  const issuer = input.issuer == null || input.issuer === '' ? undefined : providerId(input.issuer);
  if (!/^[a-z0-9_]+$/i.test(method) || issuer === null || !order.buyer_email) {
    throw new HttpError(400, 'mercadopago_invalid_card');
  }
  const url = new URL(config.webhookUrl);
  const description = order.items.map(item => item.name).join(', ').slice(0, 200);
  const attempt = await rpc<{ id: string; send: boolean }>('actv_acquire_mp_dispatch', {
    p_order_id: order.order_id, p_live_mode: order.live_mode,
  });
  if (attempt.send !== true || !attempt.id) return await getMercadoPagoDirectState(order);
  url.searchParams.set('attempt_id', attempt.id);
  const payload = {
    token,
    payment_method_id: method,
    issuer_id: issuer,
    installments: 1,
    transaction_amount: order.amount / 100,
    application_fee: order.application_fee_amount > 0 ? order.application_fee_amount / 100 : undefined,
    description,
    external_reference: attempt.id,
    payer: { email: order.buyer_email },
    notification_url: url.href,
    three_d_secure_mode: 'optional',
    capture: true,
    binary_mode: false,
  };
  let submitted;
  try {
    submitted = await submitMercadoPagoSandboxPayment(config.accessToken, payload, attempt.id);
  } catch (error) {
    const diagnostic = error instanceof HttpError ? error.diagnostic : undefined;
    const isCardInput = error instanceof HttpError && error.code === 'mercadopago_card_input_rejected';
    if (error instanceof HttpError && error.code === 'mercadopago_sandbox_10107') {
      console.warn(JSON.stringify({ component: 'actv-mercadopago-direct', code: 'mercadopago_sandbox_10107',
        pricingConfirmed: diagnostic?.providerFields?.includes('error_pricing') === true, attemptId: attempt.id }));
    }
    const status = diagnostic?.providerStatus;
    const outcome = isCardInput ? 'card_input_rejected'
      : status === 0 ? 'transport_error'
      : typeof status === 'number' && status >= 400 ? 'provider_response_error'
      : typeof status === 'number' && status >= 200 && status < 300 ? 'invalid_response' : 'unclassified_failure';
    await noteSubmission(order, attempt.id, outcome, status || null, diagnostic?.providerError, diagnostic?.providerCauseCodes);
    if (!isCardInput) throw error;
    const rejected = await rpc<boolean>('actv_reject_mp_submission', {
      p_attempt_id: attempt.id, p_live_mode: order.live_mode,
    });
    const current = await getMercadoPagoDirectState(order);
    return { ...current, cardInputRejected: rejected && current.retryAllowed };
  }
  const { payment, httpStatus } = submitted;
  const paymentId = providerId(payment.id);
  if (!paymentId) {
    await noteSubmission(order, attempt.id, 'invalid_response', httpStatus);
    throw new HttpError(503, 'mercadopago_payment_pending');
  }
  const challenge = payment.status_detail === 'pending_challenge' ? readChallenge(payment.three_ds_info) : undefined;
  // Persist even if the provider's subsequent authenticated read is temporarily unavailable.
  try {
    await rpc('actv_record_mp_direct_notice', {
      p_attempt_id: attempt.id, p_payment_id: paymentId, p_live_mode: order.live_mode,
      p_challenge_url: challenge?.url, p_challenge_request: challenge?.creq,
    });
  } finally {
    await noteSubmission(order, attempt.id, 'payment_received', httpStatus);
  }
  return getMercadoPagoDirectState(order);
}

async function noteSubmission(order: DirectOrder, attemptId: string, outcome: string, httpStatus: number | null,
  providerError?: string, causeCodes?: string[]) {
  try {
    await rpc('actv_note_mp_submission_outcome', { p_attempt_id: attemptId, p_live_mode: order.live_mode,
      p_outcome: outcome, p_http_status: httpStatus, p_provider_error: providerError ?? null, p_cause_codes: causeCodes ?? [] });
  } catch {
    // Failure to retain diagnostics never changes the financial handling or causes another provider POST.
    console.error(JSON.stringify({ component: 'actv-mercadopago-direct', code: 'submission_diagnostic_write_failed',
      attemptId }));
  }
}

export async function getMercadoPagoDirectState(order: DirectOrder) {
  const config = await settings(undefined, order);
  const attempt = await rpc<(Attempt & { order: DirectOrder }) | null>('actv_claim_mp_direct', {
    p_order_id: order.order_id, p_live_mode: order.live_mode,
  });
  const current = attempt ? await lookupAttempt(attempt) : { order, challenge: undefined, failure: null };
  const status = await rpc<Pick<Attempt, 'challenge_url' | 'challenge_request'> & { state: string; dispatch_available?: boolean; notice_pending?: boolean } | null>(
    'actv_mp_attempt_state', { p_order_id: order.order_id },
  );
  const safeWithoutCharge = !current.failure && (!status || (!status.notice_pending && (status.state === 'rejected' || status.dispatch_available === true)));
  const expired = Date.parse(current.order.expires_at) <= Date.now();
  if (expired && current.order.state === 'pending' && safeWithoutCharge) {
    current.order = await closeMercadoPagoDirect(current.order);
  }
  return { order: current.order, publicKey: config.publicKey, challenge: !current.failure && !expired && current.order.state === 'pending' ? current.challenge ??
    (status?.state === 'action_required' ? readChallenge({ external_resource_url: status.challenge_url, creq: status.challenge_request }) : undefined) : undefined,
    retryAllowed: !current.failure && current.order.state === 'pending' && !expired && safeWithoutCharge,
    cardInputRejected: false };
}

async function lookupAttempt(attempt: Attempt & { order: DirectOrder }) {
  let current: Awaited<ReturnType<typeof syncAttempt>>;
  let failure: string | null = null;
  let retryAfterSeconds: number | null = null;
  try {
    current = await syncAttempt(attempt.order, attempt);
    if (current.unmatched) failure = 'mercadopago_payment_not_found';
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    failure = error.code;
    if (error instanceof MercadoPagoReadError) {
      retryAfterSeconds = error.retryAfterSeconds;
      console.warn(JSON.stringify({ component: 'actv-mercadopago-lookup', orderId: attempt.order.order_id,
        attemptId: attempt.id, code: error.code, providerRequestId: error.providerRequestId }));
    }
    current = { order: attempt.order, challenge: undefined };
  }
  if (attempt.checked_at) {
    await rpc(retryAfterSeconds === null ? 'actv_note_mp_direct_lookup' : 'actv_defer_mp_direct_lookup', {
      ...(retryAfterSeconds !== null && { p_wait: retryAfterSeconds }),
      p_attempt_id: attempt.id, p_checked_at: attempt.checked_at, p_notice_version: attempt.notice_version,
      p_failure: failure,
    });
  }
  return { ...current, failure };
}

export async function reconcileMercadoPagoDirect() {
  if (!mercadoPagoWebhookConfig()) throw new HttpError(503, 'mercadopago_webhook_configuration');
  const attempt = await rpc<(Attempt & { order: DirectOrder }) | null>('actv_claim_mp_direct', {
    p_order_id: null, p_live_mode: servicingMode(),
  });
  if (!attempt) return null;
  const { failure } = await lookupAttempt(attempt);
  if (failure && failure !== 'mercadopago_payment_not_found') {
    console.error(JSON.stringify({ component: 'actv-mercadopago-reconcile', code: failure,
      orderId: attempt.order.order_id, attemptId: attempt.id }));
  }
  return { failed: !!failure && failure !== 'mercadopago_payment_not_found' };
}
