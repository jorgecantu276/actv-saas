import { buyerEmail, HttpError, liveMode, rpc, uuid } from '../../http.ts';
import { checkoutSummary, onlineStatus as projectStatus } from '../../registration/online-status.ts';
import { mercadoPagoEnabled, startMercadoPagoCheckout, syncMercadoPagoCheckout } from './mercado-pago-checkout.ts';
import { checkoutReservationFailure, requireOnlineProvider, parseItems, type Order } from '../../registration/orders.ts';
import { closeMercadoPagoDirect, getMercadoPagoDirectState, readMercadoPagoDirect,
  recoverMercadoPagoDirect, reserveMercadoPagoDirect, submitMercadoPagoDirect } from './mercado-pago-direct.ts';

type OnlineStatus = (order: Order, checkoutUrl?: string) => Promise<Record<string, unknown>>;

export async function handleMercadoPagoDirect(input: Record<string, unknown>, onlineStatus: OnlineStatus) {
  if (liveMode()) throw new HttpError(503, 'mercadopago_not_available');
  if (input.action === 'reserve_mp' || input.action === 'recover_mp') {
    const requestId = uuid(input.idempotencyKey);
    const eventId = uuid(input.eventId);
    const order = input.action === 'recover_mp' ? await recoverMercadoPagoDirect(eventId, requestId)
      : await reserveMercadoPagoDirect(eventId, requestId, parseItems(input.participants, false),
        buyerEmail(input.buyerEmail).toLowerCase());
    if (!order) throw new HttpError(404, 'record_not_found');
    requireOnlineProvider(order, 'mercadopago');
    return { ...await onlineStatus(order), orderToken: order.status_token };
  }
  if (input.action === 'open_mp' || input.action === 'submit_mp' || input.action === 'cancel_mp') {
    const order = await readMercadoPagoDirect(uuid(input.orderId), uuid(input.orderToken));
    if (!order || order.live_mode || order.channel !== 'online') throw new HttpError(404, 'record_not_found');
    requireOnlineProvider(order, 'mercadopago');
    if (order.state !== 'pending') return onlineStatus(order);
    if (input.action === 'cancel_mp') return onlineStatus(await closeMercadoPagoDirect(order));
    const result = input.action === 'submit_mp' ? await submitMercadoPagoDirect(order, input)
      : await getMercadoPagoDirectState(order);
    return { ...await onlineStatus(result.order), mercadoPago: {
      publicKey: result.publicKey, retryAllowed: result.retryAllowed, challenge: result.challenge,
      cardInputRejected: result.cardInputRejected,
    } };
  }
  throw new HttpError(400, 'invalid_action');
}

export async function resumeMercadoPago(order: Order, input: Record<string, unknown>) {
  // New projections include the flow. During a rolling upgrade only older rows need the second read.
  if (order.mercadopago_direct) return projectStatus(order, undefined, true);
  if (order.mercadopago_direct === undefined && order.state === 'pending') {
    const direct = await readMercadoPagoDirect(order.order_id, order.status_token);
    if (direct) return projectStatus(direct, undefined, true);
  }
  if (
    order.state === 'pending' && typeof input.paymentId === 'string' &&
    /^[1-9]\d{0,18}$/.test(input.paymentId)
  ) {
    order = await syncMercadoPagoCheckout(order, input.paymentId);
  }
  if (input.action === 'resume' && order.state === 'pending') {
    return projectStatus(order, (await startMercadoPagoCheckout(order))?.checkoutUrl);
  }
  return projectStatus(order, undefined, true);
}

export async function startMercadoPago(input: Record<string, unknown>, email: string) {
  if (!mercadoPagoEnabled()) throw new HttpError(503, 'mercadopago_not_available');
  const order = await rpc<Order>('actv_create_mercadopago_order', {
    p_event_id: uuid(input.eventId),
    p_request_id: uuid(input.idempotencyKey),
    p_items: parseItems(input.participants, false),
    p_buyer_email: email.toLowerCase(),
    p_live_mode: liveMode(),
  }, checkoutReservationFailure);
  return {
    ...checkoutSummary(order),
    orderToken: order.status_token,
    checkoutUrl: order.state === 'pending'
      ? (await startMercadoPagoCheckout(order))?.checkoutUrl
      : undefined,
  };
}
