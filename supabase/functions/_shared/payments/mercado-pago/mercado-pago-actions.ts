import { buyerEmail, HttpError, liveMode, uuid } from '../../http.ts';
import { parseItems, type Order } from '../../registration/orders.ts';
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
    return { ...await onlineStatus(order), orderToken: order.status_token };
  }
  if (input.action === 'open_mp' || input.action === 'submit_mp' || input.action === 'cancel_mp') {
    const order = await readMercadoPagoDirect(uuid(input.orderId), uuid(input.orderToken));
    if (!order || order.live_mode || order.channel !== 'online') throw new HttpError(404, 'record_not_found');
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
