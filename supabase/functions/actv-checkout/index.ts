import { body, buyerEmail, db, field, handler, HttpError, liveMode, rpc, uuid } from '../_shared/http.ts';
import {
  mercadoPagoEnabled,
  startMercadoPagoCheckout,
  syncMercadoPagoCheckout,
} from '../_shared/mercado-pago-checkout.ts';
import {
  closeMercadoPagoDirect,
  getMercadoPagoDirectState,
  mercadoPagoAvailableForEvent,
  readMercadoPagoDirect,
  recoverMercadoPagoDirect,
  reserveMercadoPagoDirect,
  submitMercadoPagoDirect,
} from '../_shared/mercado-pago-direct.ts';
import {
  createOrder,
  getOrder,
  type Order,
  orderResult,
  parseItems,
  providerContext,
} from '../_shared/orders.ts';
import {
  attachProvider,
  createCheckoutSession,
  createElementsIntent,
  elementsPublishableKey,
  objectId,
  type Stripe,
  stripeClient,
  stripeOptions,
  stripeRedirect,
  syncCheckout,
  syncElementsIntent,
} from '../_shared/stripe.ts';

interface Catalog {
  event_id: string;
  slug: string;
  name: string;
  date: string;
  description: string | null;
  available: number | null;
  currency: string;
  payment_providers?: ('stripe' | 'mercadopago')[];
  packages: Array<{ package: number; name: string; amount: number; currency?: string }>;
  registration_policy?: Record<string, unknown>;
}

async function createBoundCheckout(stripe: Stripe, order: Order, account: string) {
  const session = await createCheckoutSession(stripe, order, account);
  // Stripe may return the initial idempotent response for a session that has since completed.
  // Persist its identity, then read its current status before returning any Checkout URL.
  await attachProvider(order, account, session.id, objectId(session.payment_intent));
  return session.id;
}

async function refreshCheckout(stripe: Stripe, order: Order, account: string, sessionId: string) {
  const session = await stripe.checkout.sessions.retrieve(sessionId, {}, stripeOptions(account));
  if (session.id !== sessionId) throw new HttpError(409, 'provider_checkout_mismatch');
  if (session.status === 'open' && session.url && session.livemode === order.live_mode) {
    return { order, checkoutUrl: stripeRedirect(session.url, 'checkout.stripe.com') };
  }
  const updated = await syncCheckout(stripe, account, sessionId, order.order_id);
  return { order: updated ?? order };
}

async function onlineStatus(order: Order, checkoutUrl?: string) {
  const { registrations: _registrations, ...result } = orderResult(order);
  if (!result.folios.length || !order.event_id) return { ...result, checkoutUrl };

  // The order has already been authorized by its private status token.
  const { data } = await db().from('eventos').select('nombre_carrera,fecha,distancia')
    .eq('id', order.event_id).abortSignal(AbortSignal.timeout(2000)).maybeSingle();
  return {
    ...result,
    race: data?.nombre_carrera ? { name: data.nombre_carrera, date: data.fecha, distance: data.distancia } : undefined,
  };
}

export const checkoutHandler = handler('actv-checkout', async (request) => {
  const input = await body(request);
  if (input.action === 'event') {
    const slug = field(input.slug, 160);
    const catalog = await rpc<Catalog | null>('actv_catalog', { p_slug: slug });
    if (!catalog) throw new HttpError(404, 'event_not_found');
    const { event_id, name, date, description, available, currency, packages } = catalog;
    const availableProviders = catalog.payment_providers ?? ['stripe'];
    const mercadoPagoAvailable = availableProviders.includes('mercadopago') &&
      await mercadoPagoAvailableForEvent(event_id).catch(() => false);
    return {
      event: {
        id: event_id,
        slug: catalog.slug,
        name,
        date,
        description,
        available,
        registrationPolicy: catalog.registration_policy,
        stripeElementsAvailable: !!elementsPublishableKey(),
        paymentProviders: availableProviders.filter((provider) =>
          provider === 'stripe' || mercadoPagoAvailable
        ),
        options: packages.map((item) => ({
          id: item.package,
          name: item.name,
          amountMinor: item.amount,
          currency: item.currency ?? currency,
        })),
      },
    };
  }
  if (typeof input.action === 'string' && ['reserve_mp', 'recover_mp', 'open_mp', 'submit_mp', 'cancel_mp'].includes(input.action)) {
    return handleMercadoPagoDirect(input);
  }
  if (typeof input.action === 'string' && ['reserve_elements', 'recover_elements', 'open_elements', 'cancel_elements'].includes(input.action)) {
    return handleStripeElements(input);
  }

  if (input.action === 'status' || input.action === 'resume') {
    let order = await getOrder(uuid(input.orderId), uuid(input.orderToken), null);
    if (order.channel !== 'online') throw new HttpError(404, 'record_not_found');
    if (order.stripe_elements) {
      if (order.state === 'pending' && (order.provider_payment_id || Date.parse(order.expires_at) <= Date.now()) &&
        await rpc<boolean>('actv_claim_stripe_elements_check', { p_order_id: order.order_id })) {
        const account = providerContext(order, 'online');
        const current = await syncElementsIntent(stripeClient(), account, order);
        const stripeRetryAllowed = current.order.state === 'pending' &&
          current.intent?.status === 'requires_payment_method' && !!current.intent.last_payment_error;
        return { ...await onlineStatus(current.order), stripeRetryAllowed };
      }
      return onlineStatus(order);
    }
    if (order.provider === 'mercadopago') {
      if (
        order.state === 'pending' && typeof input.paymentId === 'string' &&
        /^[1-9]\d{0,18}$/.test(input.paymentId)
      ) {
        order = await syncMercadoPagoCheckout(order, input.paymentId);
      }
      if (input.action === 'resume' && order.state === 'pending') {
        return onlineStatus(order, (await startMercadoPagoCheckout(order))?.checkoutUrl);
      }
      return onlineStatus(order);
    }
    if (input.action === 'resume' && order.state === 'pending') {
      const account = providerContext(order, 'online');
      const stripe = stripeClient();
      const sessionId = order.provider_session_id ?? await createBoundCheckout(stripe, order, account);
      const current = await refreshCheckout(stripe, order, account, sessionId);
      return onlineStatus(current.order, current.checkoutUrl);
    }
    return onlineStatus(order);
  }
  if (input.action !== 'start') throw new HttpError(400, 'invalid_action');

  const email = buyerEmail(input.buyerEmail);
  if (input.provider !== undefined && input.provider !== 'stripe' && input.provider !== 'mercadopago') {
    throw new HttpError(400, 'invalid_provider');
  }
  if (input.provider === 'mercadopago') {
    if (!mercadoPagoEnabled()) throw new HttpError(503, 'mercadopago_not_available');
    const order = await rpc<Order>('actv_create_mercadopago_order', {
      p_event_id: uuid(input.eventId),
      p_request_id: uuid(input.idempotencyKey),
      p_items: parseItems(input.participants, false),
      p_buyer_email: email.toLowerCase(),
      p_live_mode: liveMode(),
    });
    const { registrations: _registrations, ...result } = orderResult(order);
    return {
      ...result,
      orderToken: order.status_token,
      checkoutUrl: order.state === 'pending'
        ? (await startMercadoPagoCheckout(order))?.checkoutUrl
        : undefined,
    };
  }
  if (elementsPublishableKey()) throw new HttpError(409, 'embedded_payment_required');
  const stripe = stripeClient();
  const order = await createOrder({
    eventId: uuid(input.eventId),
    requestId: uuid(input.idempotencyKey),
    channel: 'online',
    items: parseItems(input.participants, false),
    operator: null,
    relay: false,
    email: email.toLowerCase(),
  });
  const account = providerContext(order, 'online');
  const { registrations: _registrations, ...result } = orderResult(order);
  const response = { ...result, orderToken: order.status_token };
  if (order.state !== 'pending') return response;

  const sessionId = order.provider_session_id ?? await createBoundCheckout(stripe, order, account);
  const current = await refreshCheckout(stripe, order, account, sessionId);
  const { registrations: _current, ...currentResult } = orderResult(current.order);
  return { ...currentResult, orderToken: order.status_token, checkoutUrl: current.checkoutUrl };
}, true);

async function handleMercadoPagoDirect(input: Record<string, unknown>) {
  if (input.action === 'reserve_mp' || input.action === 'recover_mp') {
    const requestId = uuid(input.idempotencyKey);
    const eventId = uuid(input.eventId);
    const order = input.action === 'recover_mp' ? await recoverMercadoPagoDirect(eventId, requestId)
      : await reserveMercadoPagoDirect(eventId, requestId, parseItems(input.participants, false),
        buyerEmail(input.buyerEmail).toLowerCase());
    if (!order) throw new HttpError(404, 'record_not_found');
    return { ...await onlineStatus(order), orderToken: order.status_token };
  }
  if (input.action === 'open_mp' || input.action === 'submit_mp' || input.action === 'cancel_mp') {
    const order = await readMercadoPagoDirect(uuid(input.orderId), uuid(input.orderToken));
    if (!order) throw new HttpError(404, 'record_not_found');
    if (order.state !== 'pending') return onlineStatus(order);
    if (input.action === 'cancel_mp') return onlineStatus(await closeMercadoPagoDirect(order));
    const result = input.action === 'submit_mp' ? await submitMercadoPagoDirect(order, input)
      : await getMercadoPagoDirectState(order);
    return { ...await onlineStatus(result.order), mercadoPago: {
      publicKey: result.publicKey, retryAllowed: result.retryAllowed, challenge: result.challenge,
    } };
  }
  throw new HttpError(400, 'invalid_action');
}

async function handleStripeElements(input: Record<string, unknown>) {
  if (input.action === 'reserve_elements' || input.action === 'recover_elements') {
    const requestId = uuid(input.idempotencyKey);
    const eventId = uuid(input.eventId);
    const order = input.action === 'recover_elements'
      ? await rpc<Order | null>('actv_recover_stripe_elements', {
        p_request_id: requestId, p_event_id: eventId, p_live_mode: liveMode(),
      })
      : await reserveElements(input, eventId, requestId);
    if (!order) throw new HttpError(404, 'record_not_found');
    return { ...await onlineStatus(order), orderToken: order.status_token };
  }
  if (input.action === 'open_elements' || input.action === 'cancel_elements') {
    let order = await getOrder(uuid(input.orderId), uuid(input.orderToken), null);
    if (!order.stripe_elements) throw new HttpError(404, 'record_not_found');
    if (order.state !== 'pending') return onlineStatus(order);
    const account = providerContext(order, 'online');
    const stripe = stripeClient();
    const cancel = input.action === 'cancel_elements';
    const publishableKey = elementsPublishableKey();
    if (!cancel && !publishableKey) throw new HttpError(503, 'payment_configuration_required');
    if (!cancel && !order.provider_payment_id && Date.parse(order.expires_at) > Date.now()) {
      order = await createElementsIntent(stripe, account, order);
    }
    const current = await syncElementsIntent(stripe, account, order, cancel);
    const intent = current.intent;
    const payment = !cancel && current.order.state === 'pending' && intent?.client_secret &&
        Date.parse(current.order.expires_at) > Date.now() &&
        (intent.status === 'requires_payment_method' || intent.status === 'requires_action')
      ? { account, publishableKey, clientSecret: intent.client_secret, actionRequired: intent.status === 'requires_action' }
      : undefined;
    return { ...await onlineStatus(current.order), payment };
  }
  throw new HttpError(400, 'invalid_action');
}

function reserveElements(input: Record<string, unknown>, eventId: string, requestId: string) {
  if (!elementsPublishableKey()) throw new HttpError(503, 'payment_configuration_required');
  stripeClient(); // Validate both configured keys before taking event capacity.
  return rpc<Order>('actv_reserve_stripe_elements', {
    p_event_id: eventId, p_request_id: requestId, p_live_mode: liveMode(),
    p_buyer_email: buyerEmail(input.buyerEmail).toLowerCase(),
    p_items: parseItems(input.participants, false),
  });
}

export default { fetch: checkoutHandler };
