import { handler, HttpError, liveMode, rpc, uuid } from '../_shared/http.ts';
import { verifyMercadoPagoWebhook } from '../_shared/mercado-pago.ts';
import { mercadoPagoConfig, syncMercadoPagoCheckout } from '../_shared/mercado-pago-checkout.ts';
import type { Order } from '../_shared/orders.ts';
import { mercadoPagoWebhookConfig } from '../_shared/mercado-pago-direct.ts';

export const webhookHandler = handler('actv-mercadopago-webhook', async (request) => {
  const attempts = new URL(request.url).searchParams.getAll('attempt_id');
  if (attempts.length) {
    const config = mercadoPagoWebhookConfig();
    if (!config) throw new HttpError(503, 'mercadopago_not_available');
    if (attempts.length !== 1) throw new HttpError(400, 'mercadopago_attempt_required');
    const notice = await verifyMercadoPagoWebhook(request, config.webhookSecret);
    const queued = await rpc<boolean>('actv_record_mp_direct_notice', {
      p_attempt_id: uuid(attempts[0]), p_payment_id: notice.paymentId, p_live_mode: liveMode(),
    });
    return { received: true, queued };
  }
  const { webhookSecret } = mercadoPagoConfig();
  const notice = await verifyMercadoPagoWebhook(request, webhookSecret);
  const references = new URL(request.url).searchParams.getAll('order_id');
  if (references.length !== 1) throw new HttpError(400, 'mercadopago_order_required');
  const order = await rpc<Order | null>('actv_read_order', { p_order_id: uuid(references[0]) });
  if (!order || order.provider !== 'mercadopago') return { received: true, ignored: true };
  await syncMercadoPagoCheckout(order, notice.paymentId);
  return { received: true };
});

export default { fetch: webhookHandler };
