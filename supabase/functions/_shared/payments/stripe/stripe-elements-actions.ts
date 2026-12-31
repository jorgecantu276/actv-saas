import { buyerEmail, HttpError, liveMode, raceRpc, rpc, uuid } from '../../http.ts';
import { checkoutReservationFailure, createOrder, getOrder, requireOnlineProvider, parseItems, providerContext, type Order } from '../../registration/orders.ts';
import { checkoutSummary, onlineStatus as projectStatus } from '../../registration/online-status.ts';
import { attachProvider, createCheckoutSession, objectId, type Stripe, stripeOptions, stripeRedirect, syncCheckout,
  createElementsIntent, elementsPublishableKey, stripeClient, syncElementsIntent } from './stripe.ts';

type OnlineStatus = (order: Order, checkoutUrl?: string) => Promise<Record<string, unknown>>;

export async function handleStripeElements(input: Record<string, unknown>, onlineStatus: OnlineStatus) {
  if (input.action === 'reserve_elements' || input.action === 'recover_elements') {
    const requestId = uuid(input.idempotencyKey);
    const eventId = uuid(input.eventId);
    const order = input.action === 'recover_elements'
      ? await rpc<Order | null>('actv_recover_stripe_elements', {
        p_request_id: requestId, p_event_id: eventId, p_live_mode: liveMode(),
      })
      : await reserveElements(input, eventId, requestId);
    if (!order) throw new HttpError(404, 'record_not_found');
    requireOnlineProvider(order, 'stripe');
    return { ...await onlineStatus(order), orderToken: order.status_token };
  }
  if (input.action === 'open_elements' || input.action === 'cancel_elements') {
    let order = await getOrder(uuid(input.orderId), uuid(input.orderToken), null);
    if (!order.stripe_elements || order.channel !== 'online' || order.live_mode !== liveMode()) {
      throw new HttpError(404, 'record_not_found');
    }
    requireOnlineProvider(order, 'stripe');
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
  return raceRpc<Order>(eventId, 'reserve', 'actv_reserve_stripe_elements', {
    p_event_id: eventId, p_request_id: requestId, p_live_mode: liveMode(),
    p_buyer_email: buyerEmail(input.buyerEmail).toLowerCase(),
    p_items: parseItems(input.participants, false),
  }, checkoutReservationFailure);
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

export async function resumeStripe(order: Order, resume: boolean) {
  if (order.stripe_elements) {
    if (order.state === 'pending' && (order.provider_payment_id || Date.parse(order.expires_at) <= Date.now()) &&
      await rpc<boolean>('actv_claim_stripe_elements_check', { p_order_id: order.order_id })) {
      const account = providerContext(order, 'online');
      const current = await syncElementsIntent(stripeClient(), account, order);
      const stripeRetryAllowed = current.order.state === 'pending' &&
        current.intent?.status === 'requires_payment_method' && !!current.intent.last_payment_error;
      return { ...await projectStatus(current.order, undefined, true), stripeRetryAllowed };
    }
    return projectStatus(order, undefined, true);
  }
  if (resume && order.state === 'pending') {
    const account = providerContext(order, 'online');
    const stripe = stripeClient();
    const sessionId = order.provider_session_id ?? await createBoundCheckout(stripe, order, account);
    const current = await refreshCheckout(stripe, order, account, sessionId);
    return projectStatus(current.order, current.checkoutUrl, true);
  }
  return projectStatus(order, undefined, true);
}

export async function startStripeCheckout(input: Record<string, unknown>, email: string) {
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
  if (order.state !== 'pending') return { ...checkoutSummary(order), orderToken: order.status_token };

  const sessionId = order.provider_session_id ?? await createBoundCheckout(stripe, order, account);
  const current = await refreshCheckout(stripe, order, account, sessionId);
  return { ...checkoutSummary(current.order), orderToken: order.status_token, checkoutUrl: current.checkoutUrl };
}
