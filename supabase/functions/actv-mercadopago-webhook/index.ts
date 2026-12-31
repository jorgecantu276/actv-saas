import { mpRpc, servicingMode } from '../_shared/payments/mercado-pago/mercado-pago-mode.ts';
import { body, handler, HttpError, liveMode, rpc, uuid } from '../_shared/http.ts';
import { mercadoPagoChargebackTopic, providerId, verifyMercadoPagoWebhook } from '../_shared/payments/mercado-pago/mercado-pago.ts';
import { mercadoPagoConfig, syncMercadoPagoCheckout } from '../_shared/payments/mercado-pago/mercado-pago-checkout.ts';
import type { Order } from '../_shared/registration/orders.ts';
import { mercadoPagoWebhookConfig } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';

export const webhookHandler = handler('actv-mercadopago-webhook', async (request) => {
  const params = new URL(request.url).searchParams;
  const topic = params.get('type');
  const mode = servicingMode();
  if (params.has('order_id') && (mode || params.has('attempt_id'))) throw new HttpError(400, 'mercadopago_order_required');
  let chargeback: Record<string, unknown> | undefined;
  if (mode || topic === mercadoPagoChargebackTopic || topic === null) chargeback = await body(request);
  if (mode && (chargeback?.live_mode !== true || chargeback.type !== (topic ?? mercadoPagoChargebackTopic) ||
    (chargeback.application_id != null && providerId(chargeback.application_id) !== Deno.env.get('ACTV_MP_LIVE_OAUTH_CLIENT_ID')))) {
    throw new HttpError(400, 'mercadopago_notice_mismatch');
  }
  if (mode && topic === 'payment' &&
      providerId((chargeback?.data as { id?: unknown } | undefined)?.id) !== params.get('data.id')) {
    throw new HttpError(400, 'mercadopago_notice_mismatch');
  }
  if (topic === mercadoPagoChargebackTopic || (topic === null && chargeback?.type === mercadoPagoChargebackTopic)) {
    const config = mercadoPagoWebhookConfig();
    if (!config) throw new HttpError(503, 'mercadopago_not_available');
    const { paymentId: caseId } = await verifyMercadoPagoWebhook(request, config.webhookSecret, Date.now(), mercadoPagoChargebackTopic);
    // Mercado Pago's dashboard sends a generic test.created body for a simulated
    // chargeback. Acknowledge only the signed sandbox probe; it is not a case.
    if (!mode && chargeback?.type === 'test' && chargeback?.action === 'test.created' && chargeback?.live_mode === false) {
      const data = chargeback.data as { id?: unknown } | undefined;
      if (providerId(data?.id) !== caseId) throw new HttpError(400, 'mercadopago_chargeback_mismatch');
      return { received: true, simulated: true };
    }
    if ((chargeback?.live_mode != null && chargeback.live_mode !== mode) || (chargeback?.type != null && chargeback.type !== mercadoPagoChargebackTopic)) {
      throw new HttpError(400, 'mercadopago_chargeback_mismatch');
    }
    const data = chargeback?.data as { id?: unknown; payment_id?: unknown } | undefined;
    // Large numeric case IDs lose precision in JSON. The query value is the signed identity.
    const bodyId = providerId(data?.id);
    if (bodyId && bodyId !== caseId) throw new HttpError(400, 'mercadopago_chargeback_mismatch');
    await mpRpc('actv_queue_mp_chargeback', {
      p_case: caseId, p_payment: providerId(data?.payment_id), p_collector: providerId(chargeback?.user_id),
    });
    return { received: true, queued: true };
  }

  const attempts = params.getAll('attempt_id');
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
  if (!params.has('order_id')) {
    // Application-level payment notifications can omit ACTV's attempt reference.
    // Requeue only a payment already bound to our direct ledger; unresolved
    // attempts are independently searched by the scheduled reconciliation worker.
    const config = mercadoPagoWebhookConfig();
    if (!config) throw new HttpError(503, 'mercadopago_not_available');
    const notice = await verifyMercadoPagoWebhook(request, config.webhookSecret);
    const queued = await rpc<boolean>('actv_queue_bound_mp_direct_notice', {
      p_payment_id: notice.paymentId, p_live_mode: liveMode(),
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

const server = { fetch: webhookHandler };
export default server;
