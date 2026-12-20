import { buyerEmail, HttpError, liveMode, rpc, uuid } from '../../http.ts';
import { checkoutReservationFailure, getOrder, parseItems, providerContext, type Order } from '../../registration/orders.ts';
import { createElementsIntent, elementsPublishableKey, stripeClient, syncElementsIntent } from './stripe.ts';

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
    return { ...await onlineStatus(order), orderToken: order.status_token };
  }
  if (input.action === 'open_elements' || input.action === 'cancel_elements') {
    let order = await getOrder(uuid(input.orderId), uuid(input.orderToken), null);
    if (!order.stripe_elements || order.channel !== 'online' || order.live_mode !== liveMode()) {
      throw new HttpError(404, 'record_not_found');
    }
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
  }, checkoutReservationFailure);
}
