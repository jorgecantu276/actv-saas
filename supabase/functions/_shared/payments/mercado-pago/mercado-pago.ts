import { HttpError } from '../../http.ts';

const api = 'https://api.mercadopago.com';
const orderIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const preferenceIdPattern = /^[A-Za-z0-9-]{1,128}$/;
const numericId = /^[1-9][0-9]{0,18}$/;
const eligiblePaymentTypes = new Set(['credit_card', 'debit_card', 'prepaid_card', 'account_money']);
const marketplaceFeeNames = new Set(['marketplace_fee', 'application_fee']);
// These validation failures occur before authorization. Unknown codes, duplicates,
// transport failures, throttling and server failures must remain reconcilable.
const invalidCardInputCauses = new Set(['2006', '2009', '2062', '3000', '3001', '3003', '3012', '3013', '3015', '3016']);

interface MercadoPagoOrder {
  orderId: string;
  collectorId: string;
  liveMode: boolean;
  amount: number;
  marketplaceFee: number;
}

export interface MercadoPagoPreferenceOrder extends MercadoPagoOrder {
  appId: string;
  expiresAt: string;
  items: { name: string; amount: number }[];
  testSeller?: boolean;
}

export interface MercadoPagoPaymentOrder extends MercadoPagoOrder {
  preferenceId: string;
}

interface MercadoPagoUrls {
  webhookUrl: string;
  success: string;
  pending: string;
  failure: string;
}

type Data = Record<string, unknown>;
export interface MercadoPagoFetchedPayment extends Readonly<Record<string, unknown>> {
  readonly id: number | string;
}
const fetchedPayment = new WeakMap<MercadoPagoFetchedPayment, { accessToken: string; payment: Data }>();

function record(value: unknown): Data | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Data : null;
}

export function providerId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value)) value = String(value);
  return typeof value === 'string' && numericId.test(value) ? value : null;
}

export function toMinor(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string' || !/^[0-9]+(?:\.[0-9]{1,2})?$/.test(value)) return null;
  const [whole, fractional = ''] = value.split('.');
  const minor = Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

function assertOrder(order: MercadoPagoOrder) {
  if (
    !orderIdPattern.test(order.orderId) || !numericId.test(order.collectorId) ||
    typeof order.liveMode !== 'boolean' || !Number.isSafeInteger(order.amount) || order.amount <= 0 ||
    !Number.isSafeInteger(order.marketplaceFee) || order.marketplaceFee < 0 ||
    order.marketplaceFee >= order.amount
  ) throw new HttpError(409, 'mercadopago_order_mismatch');
}

function requireHttps(value: unknown, code: string): URL {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  if (!url || url.protocol !== 'https:' || url.username || url.password) throw new HttpError(409, code);
  return url;
}

// Recovery workers persist this delay against their current lease. Never use
// a lookup retry policy to replay a payment, refund or cancellation.
export class MercadoPagoReadError extends HttpError {
  constructor(code: string, readonly retryAfterSeconds: number | null, readonly providerRequestId: string | null) {
    super(503, code);
  }
}

export function mercadoPagoRequestId(headers: Headers): string | null {
  const id = headers.get('x-request-id');
  // Accept UUID-style or opaque trace IDs, never credentials or free text.
  return id && /^[A-Za-z0-9_-]{1,128}$/.test(id) && !/^(?:APP_USR-|TEST-|Bearer|sk_live_|sk_test_)/i.test(id) ? id : null;
}

function retryAfterSeconds(value: string | null) {
  if (!value) return 60;
  const seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return 60;
  return Math.min(3600, Math.ceil(seconds));
}

function classifyReadFailure(response: Response, providerRequestId: string | null) {
  if (response.status === 401 || response.status === 403) {
    return new MercadoPagoReadError('mercadopago_seller_authorization_required', 3600, providerRequestId);
  }
  if (response.status === 429) {
    return new MercadoPagoReadError('mercadopago_rate_limited', retryAfterSeconds(response.headers.get('retry-after')), providerRequestId);
  }
  if (response.status === 404) return new MercadoPagoReadError('mercadopago_resource_pending', null, providerRequestId);
  if (response.status >= 400 && response.status < 500 && response.status !== 408) {
    return new MercadoPagoReadError('mercadopago_lookup_rejected', 3600, providerRequestId);
  }
  return new MercadoPagoReadError('mercadopago_provider_unavailable', null, providerRequestId);
}

export async function requestMercadoPago(accessToken: string, path: string, body?: Data, idempotencyKey?: string): Promise<Data> {
  const value = record(await mercadoPagoResponse(accessToken, path, body, idempotencyKey));
  if (!value) throw new HttpError(503, 'mercadopago_provider_unavailable');
  return value;
}

export async function listMercadoPagoRefunds(accessToken: string, paymentId: string): Promise<Data[]> {
  if (!providerId(paymentId)) throw new HttpError(409, 'mercadopago_payment_mismatch');
  const value = await mercadoPagoResponse(accessToken, '/v1/payments/' + paymentId + '/refunds/');
  if (!Array.isArray(value) || !value.every(item => record(item))) {
    throw new HttpError(503, 'mercadopago_provider_unavailable');
  }
  return value as Data[];
}

// Only the sandbox direct-payment adapter uses this entry point. The adapter has resolved
// a credential from the immutable sandbox order (or an isolated local fixture).
export async function submitMercadoPagoSandboxPayment(accessToken: string, payload: Data, idempotencyKey: string) {
  if (Deno.env.get('ACTV_STRIPE_MODE') === 'live') throw new HttpError(409, 'mercadopago_sandbox_only');
  const observation = { status: 0, operation: 'payment' as const };
  const value = record(await mercadoPagoResponse(accessToken, '/v1/payments', payload, idempotencyKey, undefined, observation));
  if (!value) throw new HttpError(503, 'mercadopago_provider_unavailable', { providerStatus: observation.status });
  return { payment: value, httpStatus: observation.status };
}

// The refund adapter has already verified the original seller and mode-bound
// payment. Record only response status and fixed/numeric error categories.
export async function submitMercadoPagoRefund(accessToken: string, paymentId: string, payload: Data, requestId: string) {
  if (!providerId(paymentId)) throw new HttpError(409, 'mercadopago_payment_mismatch');
  const observation = { status: 0, operation: 'refund' as const };
  try {
    const value = record(await mercadoPagoResponse(accessToken, '/v1/payments/' + paymentId + '/refunds',
      payload, requestId, undefined, observation));
    if (!value) throw new HttpError(503, 'mercadopago_provider_unavailable', { providerStatus: observation.status });
    return value;
  } catch (error) {
    if (error instanceof HttpError && error.diagnostic) {
      console.warn(JSON.stringify({ component: 'actv-mercadopago-refund', requestId,
        providerStatus: error.diagnostic.providerStatus, providerError: error.diagnostic.providerError,
        providerCauseCodes: error.diagnostic.providerCauseCodes }));
    }
    throw error;
  }
}

export async function cancelMercadoPagoPayment(accessToken: string, paymentId: string) {
  if (!providerId(paymentId)) throw new HttpError(409, 'mercadopago_payment_mismatch');
  await mercadoPagoResponse(accessToken, '/v1/payments/' + paymentId, { status: 'cancelled' }, undefined, undefined, undefined, 'PUT');
}

async function mercadoPagoResponse(accessToken: string, path: string, body?: Data, idempotencyKey?: string, caller?: string,
  submissionObservation?: { status: number; operation: 'payment' | 'refund' }, method?: 'PUT'): Promise<unknown> {
  if (body && !method && (path === '/v1/payments' || path === '/checkout/preferences') &&
      Deno.env.get('ACTV_STRIPE_MODE') === 'live') throw new HttpError(409, 'mercadopago_sandbox_only');
  const diagnoseSandboxOperation = Boolean(submissionObservation);
  if (!accessToken || !/^[A-Za-z0-9._~+/=-]+$/.test(accessToken)) {
    throw new HttpError(503, 'mercadopago_credentials_required');
  }
  let response: Response;
  try {
    response = await fetch(api + path, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: {
        authorization: 'Bearer ' + accessToken,
        ...(caller ? { 'x-caller-id': caller } : {}),
        accept: 'application/json',
        'content-type': 'application/json',
        ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(6_000),
    });
  } catch (error) {
    const providerError = error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'transport_error';
    throw new HttpError(503, 'mercadopago_provider_unavailable',
      diagnoseSandboxOperation ? { providerStatus: 0, providerError } : undefined);
  }
  if (submissionObservation) submissionObservation.status = response.status;
  if (!response.ok) {
    const providerRequestId = mercadoPagoRequestId(response.headers);
    const requestReference = idempotencyKey && orderIdPattern.test(idempotencyKey) ? idempotencyKey : null;
    const url = new URL(api + path);
    const externalReference = url.searchParams.get('external_reference');
    const attemptReference = externalReference && orderIdPattern.test(externalReference) ? externalReference : null;
    const paymentReference = /^\/v1\/payments\/(\d{1,19})(?:\/|$)/.exec(url.pathname)?.[1] ?? null;
    // Log allowlisted correlation metadata only. Payloads, arbitrary paths,
    // OAuth tokens and provider error messages can contain customer data.
    console.warn(JSON.stringify({ component: 'actv-mercadopago-api', method: method ?? (body ? 'POST' : 'GET'),
      providerStatus: response.status, providerRequestId, requestReference, attemptReference, paymentReference }));
    if (!body && !method) {
      await response.body?.cancel();
      throw classifyReadFailure(response, providerRequestId);
    }
    const code = response.status === 404 ? 'mercadopago_resource_pending' : 'mercadopago_provider_unavailable';
    if (!diagnoseSandboxOperation) {
      await response.body?.cancel();
      throw new HttpError(503, code);
    }
    // Provider text can include personal or payment data. Return only fixed field names and reason categories.
    const problem = record(await response.json().catch(() => null));
    const error = problem?.error;
    const providerError = typeof error === 'string' && /^(bad_request|forbidden|unauthorized|not_found|invalid_[a-z_]{1,24}|internal_server_error)$/.test(error)
      ? error : undefined;
    const causes = Array.isArray(problem?.cause) ? problem.cause.slice(0, 5).map(record) : [];
    const providerCauseCodes = causes.map(item => String(item?.code ?? '')).filter(value => /^\d{1,10}$/.test(value));
    if (submissionObservation?.operation === 'payment' && response.status === 400 && problem?.id == null && providerError === 'bad_request' &&
      Array.isArray(problem?.cause) && problem.cause.length === 1 && providerCauseCodes.length === 1) {
      const diagnostic = { providerStatus: 400, providerError, providerCauseCodes };
      if (invalidCardInputCauses.has(providerCauseCodes[0])) {
        throw new HttpError(422, 'mercadopago_card_input_rejected', diagnostic);
      }
      // Keep the original attempt for reconciliation. A pricing error is not
      // evidence of bad card input and must never authorize another POST.
      if (providerCauseCodes[0] === '10107') {
        const pricing = [problem.message, causes[0]?.description].includes('error_pricing');
        throw new HttpError(503, 'mercadopago_sandbox_10107', {
          ...diagnostic, providerFields: pricing ? ['error_pricing'] : [],
        });
      }
    }
    if (submissionObservation?.operation === 'refund') {
      throw new HttpError(503, code, { providerStatus: response.status, providerError, providerCauseCodes });
    }
    const vocabulary = /\b(?:application_fee|additional_info|binary_mode|card_token|capture|collector|credential|credentials|currency|email|external_reference|identification|installments|issuer|issuer_id|marketplace|notification_url|payer|payment_method|payment_method_id|scope|site_id|sponsor|sponsor_id|test|three_d_secure_mode|token|transaction_amount|webhook|unsupported|required|invalid|enabled|allowed|missing|forbidden|mandatory|not_supported|not_allowed|not_enabled)\b/gi;
    const messageFields = [problem?.message, ...causes.map(item => item?.description)]
      .flatMap(value => typeof value === 'string' ? value.slice(0, 500).toLowerCase().match(vocabulary) ?? [] : []);
    const providerFields = [...new Set(messageFields)].slice(0, 18);
    throw new HttpError(503, code, { providerStatus: response.status, providerError, providerCauseCodes, providerFields });
  }
  return await response.json().catch(() => null);
}

export async function getMercadoPagoChargeback(accessToken: string, collector: string, caseId: string, mode = false) {
  if (!providerId(collector) || !providerId(caseId)) throw new HttpError(409, 'mercadopago_chargeback_mismatch');
  const result = record(await mercadoPagoResponse(accessToken, '/v1/chargebacks/' + caseId, undefined, undefined, collector));
  const payments = Array.isArray(result?.payments) && result.payments.length <= 100
    ? result.payments.map(value => providerId(value)) : [];
  if (
    !result || providerId(result.id) !== caseId || result.live_mode !== mode ||
    (result.collector_id != null && providerId(result.collector_id) !== collector) || result.currency !== 'MXN' ||
    !payments.length || payments.some(id => id === null) ||
    (result.coverage_applied != null && typeof result.coverage_applied !== 'boolean')
  ) throw new HttpError(409, 'mercadopago_chargeback_mismatch');
  return { payments: [...new Set(payments as string[])], coverage: result.coverage_applied as boolean | null ?? null };
}

export async function verifyMercadoPagoTestSeller(accessToken: string, collectorId: string) {
  const seller = await requestMercadoPago(accessToken, '/users/me');
  if (
    providerId(seller.id) !== collectorId || seller.country_id !== 'MX' ||
    !Array.isArray(seller.tags) || !seller.tags.includes('test_user')
  ) {
    throw new HttpError(503, 'mercadopago_test_seller_required');
  }
}

function checkoutUrl(value: unknown, preferenceId: string): string {
  const url = requireHttps(value, 'mercadopago_redirect_mismatch');
  if (
    url.host !== 'www.mercadopago.com.mx' ||
    !/^\/(?:[Mm][Ll][Mm]\/)?checkout\/(?:v1\/redirect|pay|start|redirect)$/.test(url.pathname) ||
    url.searchParams.getAll('pref_id').length !== 1 || url.searchParams.get('pref_id') !== preferenceId
  ) throw new HttpError(409, 'mercadopago_redirect_mismatch');
  return url.href;
}

function parsePreference(preference: Data, order: MercadoPagoPreferenceOrder, expectedId?: string) {
  const id = preference.id;
  const providerItems = Array.isArray(preference.items) ? preference.items.map(record) : [];
  const configured = order.items.map((item) => item.amount).sort((a, b) => a - b);
  const received = providerItems.map((item) => toMinor(item?.unit_price)).sort((a, b) =>
    (a ?? -1) - (b ?? -1)
  );
  if (
    typeof id !== 'string' || !preferenceIdPattern.test(id) || (expectedId && id !== expectedId) ||
    providerId(preference.collector_id) !== order.collectorId ||
    providerId(preference.client_id) !== order.appId ||
    preference.external_reference !== order.orderId ||
    (preference.site_id != null && String(preference.site_id).toLowerCase() !== 'mlm') ||
    toMinor(preference.marketplace_fee) !== order.marketplaceFee ||
    providerItems.length !== configured.length || configured.some((value, idx) => value !== received[idx]) ||
    providerItems.some((item) => item?.currency_id !== 'MXN' || item.quantity !== 1) ||
    preference.expires !== true || preference.preference_expired === true ||
    typeof preference.expiration_date_to !== 'string' ||
    Date.parse(preference.expiration_date_to) !== Date.parse(order.expiresAt)
  ) throw new HttpError(409, 'mercadopago_preference_mismatch');
  return {
    id,
    checkoutUrl: checkoutUrl(preference.init_point, id),
  };
}

function assertPreferenceOrder(order: MercadoPagoPreferenceOrder) {
  assertOrder(order);
  // Checkout Pro uses init_point in both modes. The caller verifies the disposable test seller.
  if (!order.liveMode && order.testSeller !== true) {
    throw new HttpError(503, 'mercadopago_test_seller_required');
  }
  if (
    !numericId.test(order.appId) || !Number.isFinite(Date.parse(order.expiresAt)) || Date.parse(order.expiresAt) <= Date.now() ||
    order.items.length < 1 || order.items.length > 20 ||
    order.items.some((item) => !item.name.trim() || !Number.isSafeInteger(item.amount) || item.amount <= 0) ||
    order.items.reduce((total, item) => total + item.amount, 0) !== order.amount
  ) throw new HttpError(409, 'mercadopago_order_mismatch');
}

export async function createMercadoPagoPreference(
  accessToken: string,
  order: MercadoPagoPreferenceOrder,
  urls: MercadoPagoUrls,
) {
  assertPreferenceOrder(order);
  const webhook = requireHttps(urls.webhookUrl, 'mercadopago_webhook_configuration');
  if (
    webhook.hash || webhook.port || !webhook.hostname.includes('.') ||
    webhook.hostname.endsWith('.localhost') ||
    /^[0-9.]+$/.test(webhook.hostname) || webhook.searchParams.has('data.id') ||
    webhook.searchParams.has('type') ||
    webhook.searchParams.get('source_news') === 'ipn'
  ) throw new HttpError(409, 'mercadopago_webhook_configuration');
  webhook.searchParams.set('order_id', order.orderId);

  const success = requireHttps(urls.success, 'mercadopago_return_configuration');
  const pending = requireHttps(urls.pending, 'mercadopago_return_configuration');
  const failure = requireHttps(urls.failure, 'mercadopago_return_configuration');
  if (success.origin !== pending.origin || success.origin !== failure.origin) {
    throw new HttpError(409, 'mercadopago_return_configuration');
  }

  const preference = await requestMercadoPago(accessToken, '/checkout/preferences', {
    items: order.items.map((item, index) => ({
      id: String(index + 1),
      title: item.name,
      quantity: 1,
      currency_id: 'MXN',
      unit_price: item.amount / 100,
    })),
    external_reference: order.orderId,
    metadata: { actv_order_id: order.orderId, actv_provider: 'mercadopago' },
    marketplace_fee: order.marketplaceFee / 100,
    notification_url: webhook.href,
    back_urls: { success: success.href, pending: pending.href, failure: failure.href },
    auto_return: 'approved',
    expires: true,
    expiration_date_to: new Date(order.expiresAt).toISOString(),
    payment_methods: {
      installments: 1,
      excluded_payment_types: ['ticket', 'atm', 'bank_transfer'].map((id) => ({ id })),
    },
  });
  return parsePreference(preference, order);
}

export async function getMercadoPagoPreference(
  accessToken: string,
  preferenceId: string,
  order: MercadoPagoPreferenceOrder,
) {
  assertPreferenceOrder(order);
  if (!preferenceIdPattern.test(preferenceId)) throw new HttpError(409, 'mercadopago_preference_mismatch');
  const preference = await requestMercadoPago(accessToken, '/checkout/preferences/' + preferenceId);
  return parsePreference(preference, order, preferenceId);
}

export async function recoverMercadoPagoPreference(accessToken: string, order: MercadoPagoPreferenceOrder) {
  const query = new URLSearchParams({ external_reference: order.orderId, limit: '2' });
  const found = await requestMercadoPago(accessToken, '/checkout/preferences/search?' + query);
  const elements = Array.isArray(found.elements) ? found.elements.map(record) : [];
  const matches = elements.filter((item) => item?.external_reference === order.orderId);
  if (elements.length > 1 || matches.length > 1 || found.total !== elements.length) {
    throw new HttpError(409, 'mercadopago_duplicate_preferences');
  }
  const id = matches[0]?.id;
  return typeof id === 'string' ? getMercadoPagoPreference(accessToken, id, order) : null;
}

export async function getMercadoPagoPayment(accessToken: string, paymentId: string) {
  if (!numericId.test(paymentId)) throw new HttpError(409, 'mercadopago_payment_mismatch');
  const payment = await requestMercadoPago(accessToken, '/v1/payments/' + paymentId);
  if (providerId(payment.id) !== paymentId) throw new HttpError(409, 'mercadopago_payment_mismatch');
  const result = Object.freeze(structuredClone(payment)) as MercadoPagoFetchedPayment;
  fetchedPayment.set(result, { accessToken, payment });
  return result;
}

async function authoritativePayment(
  accessToken: string,
  paymentId: string,
  result?: MercadoPagoFetchedPayment,
) {
  const evidence = fetchedPayment.get(result ?? await getMercadoPagoPayment(accessToken, paymentId));
  if (!evidence || evidence.accessToken !== accessToken || providerId(evidence.payment.id) !== paymentId) {
    throw new HttpError(409, 'mercadopago_payment_mismatch');
  }
  return evidence.payment;
}

// A processor fee is separate from ACTV's commission. Absence of an explicit
// seller observation is distinct from a confirmed zero.
export function marketplaceFeeEvidence(payment: Readonly<Data>) {
  const observations: number[] = [];
  const sources: string[] = [];
  let invalid = false;
  function observe(source: string, value: unknown) {
    const amount = toMinor(value);
    if (amount === null || sources.includes(source)) invalid = true;
    else { sources.push(source); observations.push(amount); }
  }
  for (const field of marketplaceFeeNames) {
    if (payment[field] != null) observe(field, payment[field]);
  }
  for (const field of ['fee_details', 'charges_details']) {
    const rows = payment[field];
    if (rows == null) continue;
    if (!Array.isArray(rows)) { invalid = true; continue; }
    for (const entry of rows) {
      const row = record(entry);
      if (!row) { invalid = true; continue; }
      if (field === 'charges_details' && row.type !== 'fee') continue;
      const name = field === 'fee_details' ? row.type : row.name;
      if (typeof name !== 'string' || !marketplaceFeeNames.has(name)) continue;
      observe(field, field === 'fee_details' ? row.amount : record(row.amounts)?.original);
    }
  }
  if (invalid || new Set(observations).size > 1) return { fee: null, evidence: 'conflict' as const };
  if (!observations.length) return { fee: null, evidence: 'missing' as const };
  return { fee: observations[0], evidence: 'explicit' as const };
}

function observedMarketplaceFee(payment: Data, expected: number): number | null {
  const { fee, evidence } = marketplaceFeeEvidence(payment);
  if (evidence === 'conflict' || (fee !== null && fee !== expected)) throw new HttpError(409, 'mercadopago_fee_mismatch');
  return fee;
}

async function matchingPayment(
  accessToken: string,
  paymentId: string,
  expected: MercadoPagoPaymentOrder,
  payment: Data,
) {
  assertOrder(expected);
  const providerOrder = record(payment.order);
  const merchantOrderId = providerId(providerOrder?.id);
  const metadata = record(payment.metadata);
  const refundedAmount = toMinor(payment.transaction_amount_refunded);
  const paymentType = payment.payment_type_id ?? record(payment.payment_method)?.type;
  const reportedPaid = record(payment.transaction_details)?.total_paid_amount;
  if (
    !numericId.test(paymentId) || !preferenceIdPattern.test(expected.preferenceId) ||
    providerId(payment.id) !== paymentId || providerId(payment.collector_id) !== expected.collectorId ||
    payment.live_mode !== expected.liveMode || payment.external_reference !== expected.orderId ||
    (metadata?.actv_order_id != null && metadata.actv_order_id !== expected.orderId) ||
    (metadata?.actv_provider != null && metadata.actv_provider !== 'mercadopago') ||
    payment.currency_id !== 'MXN' || toMinor(payment.transaction_amount) !== expected.amount ||
    (reportedPaid != null && toMinor(reportedPaid) !== expected.amount) ||
    (payment.coupon_amount != null && toMinor(payment.coupon_amount) !== 0) ||
    payment.captured !== true || typeof paymentType !== 'string' || !eligiblePaymentTypes.has(paymentType) ||
    refundedAmount === null || refundedAmount > expected.amount || !merchantOrderId ||
    (providerOrder?.type != null && providerOrder.type !== 'mercadopago')
  ) throw new HttpError(409, 'mercadopago_payment_mismatch');

  const merchantOrder = await requestMercadoPago(accessToken, '/merchant_orders/' + merchantOrderId);
  const payments = Array.isArray(merchantOrder.payments) ? merchantOrder.payments.map(record) : [];
  const matching = payments.filter((entry) => providerId(entry?.id) === paymentId);
  if (
    providerId(merchantOrder.id) !== merchantOrderId ||
    providerId(record(merchantOrder.collector)?.id) !== expected.collectorId ||
    merchantOrder.external_reference !== expected.orderId ||
    merchantOrder.preference_id !== expected.preferenceId ||
    (merchantOrder.site_id != null && String(merchantOrder.site_id).toLowerCase() !== 'mlm') ||
    toMinor(merchantOrder.total_amount) !== expected.amount || matching.length !== 1 ||
    matching[0]?.currency_id !== 'MXN' || toMinor(matching[0]?.transaction_amount) !== expected.amount
  ) throw new HttpError(409, 'mercadopago_merchant_order_mismatch');

  return { paymentId, merchantOrderId, amount: expected.amount, currency: 'mxn' as const, refundedAmount };
}

export async function verifyMercadoPagoPayment(
  accessToken: string,
  paymentId: string,
  expected: MercadoPagoPaymentOrder,
  authoritative?: MercadoPagoFetchedPayment,
) {
  const payment = await authoritativePayment(accessToken, paymentId, authoritative);
  if (payment.status !== 'approved' || payment.status_detail !== 'accredited') return null;
  const proof = await matchingPayment(accessToken, paymentId, expected, payment);
  if (proof.refundedAmount !== 0) return null;
  return { ...proof, marketplaceFee: observedMarketplaceFee(payment, expected.marketplaceFee) };
}

export async function verifyMercadoPagoReversal(
  accessToken: string,
  paymentId: string,
  expected: MercadoPagoPaymentOrder & { boundPaymentId: string },
  authoritative?: MercadoPagoFetchedPayment,
) {
  if (paymentId !== expected.boundPaymentId) return null;
  const payment = await authoritativePayment(accessToken, paymentId, authoritative);
  const state = payment.status;
  if (state !== 'approved' && state !== 'refunded' && state !== 'charged_back') return null;
  if (
    state === 'approved' && payment.status_detail !== 'partially_refunded' &&
    toMinor(payment.transaction_amount_refunded) === 0
  ) return null;
  const proof = await matchingPayment(accessToken, paymentId, expected, payment);
  if (state === 'approved' && proof.refundedAmount === 0) return null;
  if (state === 'refunded' && proof.refundedAmount !== expected.amount) {
    throw new HttpError(409, 'mercadopago_refund_mismatch');
  }
  return { ...proof, state };
}

export const mercadoPagoChargebackTopic = 'topic_chargebacks_wh';
export async function verifyMercadoPagoWebhook(request: Request, secret: string, now = Date.now(),
  topic: 'payment' | typeof mercadoPagoChargebackTopic = 'payment') {
  if (!secret) throw new HttpError(503, 'mercadopago_webhook_configuration');
  const url = new URL(request.url);
  const ids = url.searchParams.getAll('data.id');
  const types = url.searchParams.getAll('type');
  // Some chargeback deliveries carry the topic only in the JSON body.
  const validTopic = types.length === 1 ? types[0] === topic : types.length === 0 && topic === mercadoPagoChargebackTopic;
  const signature = request.headers.get('x-signature');
  const requestId = request.headers.get('x-request-id');
  if (
    request.method !== 'POST' || ids.length !== 1 || !numericId.test(ids[0]) ||
    !validTopic || !signature || signature.length > 512 ||
    !requestId || !/^[A-Za-z0-9_-]{1,160}$/.test(requestId)
  ) throw new HttpError(401, 'mercadopago_invalid_signature');

  const fields = signature.split(',').map((entry) => entry.trim());
  const timestamps = fields.filter((entry) => entry.startsWith('ts='));
  const hashes = fields.filter((entry) => entry.startsWith('v1='));
  if (timestamps.length !== 1 || hashes.length !== 1) {
    throw new HttpError(401, 'mercadopago_invalid_signature');
  }
  const timestamp = timestamps[0].slice(3);
  const hex = hashes[0].slice(3);
  if (!/^(?:[0-9]{10}|[0-9]{13})$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(hex)) {
    throw new HttpError(401, 'mercadopago_invalid_signature');
  }
  const timeInMs = Number(timestamp) * (timestamp.length === 10 ? 1_000 : 1);
  if (Math.abs(now - timeInMs) > 300_000) throw new HttpError(401, 'mercadopago_invalid_signature');

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const bytes = Uint8Array.from(hex.match(/../g)!, (pair) => Number.parseInt(pair, 16));
  const manifest = 'id:' + ids[0] + ';request-id:' + requestId + ';ts:' + timestamp + ';';
  if (!await crypto.subtle.verify('HMAC', key, bytes, encoder.encode(manifest))) {
    throw new HttpError(401, 'mercadopago_invalid_signature');
  }
  return { paymentId: ids[0], requestId };
}
