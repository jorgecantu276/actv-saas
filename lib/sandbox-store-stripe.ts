import 'server-only';
import { createHash, createHmac } from 'node:crypto';

const stripeOrigin = 'https://api.stripe.com';
const stripeVersion = '2025-04-30.basil';
const checkoutMarker = 'actv-store-sandbox-v1';
const productId = 4574;
const maxUnits = 20;

export const checkoutSessionId = /^cs_test_[a-zA-Z0-9]{8,128}$/;
const requestIdFormat = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ownershipProofFormat = /^[a-f0-9]{64}$/;

export class StoreCheckoutError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type StoreConfig = { origin: string; secretKey: string; publishableKey: string };
type CartItem = { variantId: number; quantity: number };
type CheckoutItem = CartItem & { name: string; unitAmount: number };
type CheckoutInput = { requestId: string; items: CartItem[] };
type CheckoutSummary = {
  id: string;
  currency: 'MXN';
  amountTotal: number;
  fulfillment: 'pickup';
  items: CheckoutItem[];
};

type WooVariation = {
  id: number;
  parent: number;
  type: string;
  name: string;
  variation: string;
  is_in_stock: boolean;
  is_purchasable: boolean;
  prices?: { currency_code?: string; currency_minor_unit?: number; price?: string };
  add_to_cart?: { minimum?: number; maximum?: number; multiple_of?: number };
};

type StripeSession = {
  id: string;
  object: string;
  livemode: boolean;
  mode: string;
  ui_mode: string;
  currency: string;
  amount_total: number;
  client_secret?: string;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  metadata?: Record<string, string>;
};

type StripeLineItems = {
  object: 'list';
  has_more: boolean;
  data: Array<{
    quantity: number;
    description: string;
    price?: {
      currency: string;
      unit_amount: number;
      product?: { metadata?: Record<string, string> };
    };
  }>;
};

export function storeConfig(): StoreConfig {
  const origin = URL.parse(process.env.ACTV_STORE_STRIPE_SANDBOX_ORIGIN ?? '');
  const secretKey = process.env.ACTV_STORE_STRIPE_TEST_SECRET_KEY ?? '';
  const publishableKey = process.env.ACTV_STORE_STRIPE_TEST_PUBLISHABLE_KEY ?? '';
  if (!origin || origin.href !== origin.origin + '/' ||
      !['http:', 'https:'].includes(origin.protocol) ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) ||
      !/^sk_test_[a-zA-Z0-9]{16,}$/.test(secretKey) || !/^pk_test_[a-zA-Z0-9]{16,}$/.test(publishableKey)) {
    throw new StoreCheckoutError(404, 'El pago de prueba no está disponible.');
  }
  return { origin: origin.origin, secretKey, publishableKey };
}

export function checkoutInput(body: unknown): CheckoutInput {
  const { requestId, items } = (body ?? {}) as Partial<CheckoutInput>;
  if (typeof requestId !== 'string' || !requestIdFormat.test(requestId) ||
      !Array.isArray(items) || items.length < 1 || items.length > maxUnits) {
    throw new StoreCheckoutError(400, 'Revisa los artículos del carrito.');
  }
  const quantities = new Map<number, number>();
  let units = 0;
  for (const item of items) {
    if (!item || !Number.isSafeInteger(item.variantId) || item.variantId < 1 ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > maxUnits) {
      throw new StoreCheckoutError(400, 'Revisa los artículos del carrito.');
    }
    units += item.quantity;
    quantities.set(item.variantId, (quantities.get(item.variantId) ?? 0) + item.quantity);
  }
  if (units > maxUnits) throw new StoreCheckoutError(400, 'Puedes probar hasta 20 playeras por compra.');
  return {
    requestId: requestId.toLowerCase(),
    items: [...quantities.entries()].sort(([a], [b]) => a - b).map(([variantId, quantity]) => ({ variantId, quantity })),
  };
}

function safeName(value: string) {
  return value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function checkoutAmount(items: CheckoutItem[]) {
  return items.reduce((total, item) => total + item.unitAmount * item.quantity, 0);
}

async function priceCart(items: CartItem[]): Promise<CheckoutItem[]> {
  const catalogUrl = new URL('https://actv.mx/wp-json/wc/store/v1/products');
  catalogUrl.search = new URLSearchParams({
    type: 'variation',
    parent: String(productId),
    include: items.map(({ variantId }) => variantId).join(','),
    per_page: String(maxUnits),
  }).toString();
  const response = await fetch(catalogUrl, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new StoreCheckoutError(503, 'No pudimos verificar el catálogo. Intenta de nuevo.');
  const variants: unknown = await response.json();
  if (!Array.isArray(variants)) throw new StoreCheckoutError(503, 'No pudimos verificar el catálogo. Intenta de nuevo.');
  const byId = new Map((variants as WooVariation[]).filter((item) =>
    item?.parent === productId && item.type === 'variation').map((item) => [item.id, item]));
  return items.map(({ variantId, quantity }) => {
    const variant = byId.get(variantId);
    const limits = variant?.add_to_cart;
    if (variant?.is_in_stock !== true || variant.is_purchasable !== true ||
        !limits?.minimum || !limits.maximum || !limits.multiple_of ||
        ![limits.minimum, limits.maximum, limits.multiple_of].every((limit) => Number.isSafeInteger(limit) && limit > 0) ||
        quantity < limits.minimum || quantity > limits.maximum || quantity % limits.multiple_of !== 0) {
      throw new StoreCheckoutError(409, 'Una variante ya no está disponible en esa cantidad.');
    }
    const price = variant.prices;
    const unitAmount = Number(price?.price);
    if (price?.currency_code !== 'MXN' || price.currency_minor_unit !== 2 || !price.price ||
        !/^\d+$/.test(price.price) || !Number.isSafeInteger(unitAmount) || unitAmount < 100 || unitAmount > 1_000_000) {
      throw new StoreCheckoutError(409, 'El precio de una variante no está disponible.');
    }
    const name = safeName(`${variant.name} · ${variant.variation}`);
    if (!name) throw new StoreCheckoutError(409, 'Una variante ya no está disponible.');
    return { variantId, quantity, name, unitAmount };
  });
}

function proofFor(config: StoreConfig, requestId: string) {
  return createHmac('sha256', config.secretKey).update(`${checkoutMarker}:owner:${requestId}`).digest('hex');
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function checkoutCookieName(sessionId: string) {
  return 'actv_store_test_' + hash(sessionId).slice(0, 16);
}

async function stripeRequest<T>(config: StoreConfig, path: string, options?: { body: URLSearchParams; requestId: string }) {
  const headers = new Headers({
    Authorization: 'Bearer ' + config.secretKey,
    'Stripe-Version': stripeVersion,
  });
  if (options) headers.set('Idempotency-Key', `${checkoutMarker}:${options.requestId}`);
  const result = await fetch(stripeOrigin + '/v1/checkout/sessions' + path, {
    method: options ? 'POST' : 'GET',
    body: options?.body,
    headers,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!options && result.status === 404) throw new StoreCheckoutError(404, 'No encontramos este pago de prueba.');
  if (result.status === 409) throw new StoreCheckoutError(409, 'El intento está en proceso. Espera un momento y vuelve a intentarlo.');
  if (!result.ok) throw new StoreCheckoutError(502, 'Stripe no pudo completar la solicitud de prueba.');
  return await result.json() as T;
}

function verifySession(session: StripeSession, ownerProof: string, sessionId?: string) {
  if (session.object !== 'checkout.session' || !checkoutSessionId.test(session.id) || (sessionId && session.id !== sessionId) ||
      session.livemode !== false || session.mode !== 'payment' ||
      !['embedded', 'embedded_page'].includes(session.ui_mode) || session.currency !== 'mxn' ||
      session.metadata?.actv_flow !== checkoutMarker || session.metadata?.actv_owner_hash !== hash(ownerProof) ||
      session.metadata?.actv_fulfillment !== 'pickup') {
    throw new StoreCheckoutError(404, 'No encontramos este pago de prueba.');
  }
  if (!['open', 'complete', 'expired'].includes(session.status) ||
      !['paid', 'unpaid'].includes(session.payment_status) ||
      (session.payment_status === 'paid' && session.status !== 'complete')) {
    throw new StoreCheckoutError(502, 'No pudimos verificar el estado del pago de prueba.');
  }
}

export async function startStoreCheckout(config: StoreConfig, input: CheckoutInput) {
  const items = await priceCart(input.items);
  const ownerProof = proofFor(config, input.requestId);
  const form = new URLSearchParams({
    mode: 'payment',
    ui_mode: 'embedded',
    locale: 'es',
    redirect_on_completion: 'always',
    return_url: config.origin + '/tienda/confirmacion?session_id={CHECKOUT_SESSION_ID}',
    'payment_method_types[0]': 'card',
    'automatic_tax[enabled]': 'false',
    'adaptive_pricing[enabled]': 'false',
    'custom_text[submit][message]': 'Recoger en Matamoros sin costo. Es una compra de prueba.',
    'metadata[actv_flow]': checkoutMarker,
    'metadata[actv_fulfillment]': 'pickup',
    'metadata[actv_owner_hash]': hash(ownerProof),
    'payment_intent_data[metadata][actv_flow]': checkoutMarker,
    'payment_intent_data[metadata][actv_fulfillment]': 'pickup',
  });
  items.forEach(({ variantId, quantity, name, unitAmount }, index) => {
    const line = `line_items[${index}]`;
    form.set(line + '[quantity]', String(quantity));
    form.set(line + '[price_data][currency]', 'mxn');
    form.set(line + '[price_data][unit_amount]', String(unitAmount));
    form.set(line + '[price_data][product_data][name]', name);
    form.set(line + '[price_data][product_data][metadata][actv_variant_id]', String(variantId));
  });
  const created = await stripeRequest<StripeSession>(config, '', { body: form, requestId: input.requestId });
  verifySession(created, ownerProof);
  const session = await stripeRequest<StripeSession>(config, '/' + created.id);
  verifySession(session, ownerProof, created.id);
  const amountTotal = checkoutAmount(items);
  if (session.amount_total !== amountTotal) {
    throw new StoreCheckoutError(502, 'No pudimos verificar el importe del pago de prueba.');
  }
  const clientSecret = session.status === 'open' ? session.client_secret : null;
  if (session.status === 'open' && !clientSecret?.startsWith(session.id + '_secret_')) {
    throw new StoreCheckoutError(502, 'No pudimos iniciar el formulario de pago de prueba.');
  }
  const summary: CheckoutSummary = { id: session.id, amountTotal, currency: 'MXN', fulfillment: 'pickup', items };
  return {
    ownerProof,
    payload: {
      ...summary,
      publishableKey: config.publishableKey,
      clientSecret: clientSecret ?? null,
      status: session.status,
      paymentStatus: session.payment_status,
    },
  };
}

export async function getStoreCheckout(config: StoreConfig, sessionId: string, ownerProof: string) {
  if (!checkoutSessionId.test(sessionId) || !ownershipProofFormat.test(ownerProof)) {
    throw new StoreCheckoutError(404, 'No encontramos este pago de prueba.');
  }
  const path = '/' + sessionId;
  const session = await stripeRequest<StripeSession>(config, path);
  verifySession(session, ownerProof, sessionId);
  const query = new URLSearchParams({ limit: String(maxUnits), 'expand[]': 'data.price.product' });
  const lines = await stripeRequest<StripeLineItems>(config, path + '/line_items?' + query.toString());
  if (lines.object !== 'list' || lines.has_more !== false || !Array.isArray(lines.data) ||
      !lines.data.length || lines.data.length > maxUnits) {
    throw new StoreCheckoutError(502, 'No pudimos verificar los artículos del pago de prueba.');
  }
  const items = lines.data.map(({ description, quantity, price }) => {
    const variantId = Number(price?.product?.metadata?.actv_variant_id);
    const unitAmount = price?.unit_amount;
    if (!Number.isSafeInteger(variantId) || variantId < 1 || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > maxUnits ||
        price?.currency !== 'mxn' || typeof unitAmount !== 'number' || !Number.isSafeInteger(unitAmount) || unitAmount < 100 ||
        typeof description !== 'string' || !description) {
      throw new StoreCheckoutError(502, 'No pudimos verificar los artículos del pago de prueba.');
    }
    return { variantId, quantity, unitAmount, name: description };
  });
  const amountTotal = checkoutAmount(items);
  if (session.amount_total !== amountTotal) throw new StoreCheckoutError(502, 'No pudimos verificar el importe del pago de prueba.');
  const summary: CheckoutSummary = { id: session.id, amountTotal, currency: 'MXN', fulfillment: 'pickup', items };
  return { ...summary, status: session.status, paymentStatus: session.payment_status };
}
