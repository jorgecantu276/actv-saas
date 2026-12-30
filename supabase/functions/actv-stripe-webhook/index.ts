import { boundedBody, env, handler, HttpError, liveMode, rpc } from '../_shared/http.ts';
import {
  acknowledgeEvent,
  applyEvent,
  type EventRetry,
  eventTypes,
  recordEvent,
  type StoredEvent,
} from '../_shared/payments/stripe/stripe-events.ts';
import { providerOrderId, Stripe, stripeClient, stripeErrorCode } from '../_shared/payments/stripe/stripe.ts';
import { reportStripeFailure } from '../_shared/payments/stripe/provider-failure.ts';

type BackgroundGlobal = typeof globalThis & { EdgeRuntime?: { waitUntil: (work: Promise<void>) => void } };

async function processReceivedEvent(stripe: Stripe, notice: StoredEvent) {
  const identity = {
    p_live_mode: notice.live_mode,
    p_account_id: notice.account_id,
    p_event_id: notice.event_id,
  };
  const claimed = await rpc<EventRetry | null>('actv_claim_received_stripe_event', identity);
  if (!claimed) return;
  let failure: ReturnType<typeof reportStripeFailure> | undefined;
  try {
    await applyEvent(stripe, claimed);
  } catch (error) {
    failure = reportStripeFailure(error, { component: 'actv-stripe-webhook', category: 'events',
      accountId: claimed.account_id, liveMode: claimed.live_mode, eventId: claimed.event_id, orderId: claimed.order_id });
  }
  const acknowledged = await acknowledgeEvent(claimed, failure?.code ?? null, failure?.providerRequestId);
  if (acknowledged && failure) throw new HttpError(503, 'webhook_processing_pending');
}

export async function signedEvent(stripe: Stripe, raw: string, signature: string, secret: string) {
  try {
    return await stripe.webhooks.constructEventAsync(
      raw,
      signature,
      secret,
      300,
      Stripe.createSubtleCryptoProvider(),
    );
  } catch {
    throw new HttpError(400, 'invalid_webhook_signature');
  }
}

export const webhookHandler = handler('actv-stripe-webhook', async (request) => {
  const stripe = stripeClient();
  const signature = request.headers.get('stripe-signature');
  if (!signature) throw new HttpError(400, 'invalid_webhook_signature');
  const raw = await boundedBody(request, 524_288);
  const event = await signedEvent(stripe, raw, signature, env('ACTV_STRIPE_WEBHOOK_SECRET'));
  const account = event.account;
  if (!eventTypes.has(event.type)) return { received: true, ignored: true };
  if (!account?.startsWith('acct_') || event.livemode !== liveMode()) {
    console.warn(JSON.stringify({
      component: 'actv-stripe-webhook',
      code: !account?.startsWith('acct_') ? 'connect_account_missing' : 'payment_mode_mismatch',
      eventId: event.id,
      eventType: event.type,
    }));
    return { received: true, ignored: true };
  }

  const object = event.data.object as { id: string; metadata?: Stripe.Metadata };
  const isCheckout = event.type.startsWith('checkout.session.');
  const isIntent = event.type.startsWith('payment_intent.');
  const orderId = isCheckout
    ? providerOrderId(object.metadata ?? null, 'online')
    : isIntent
    ? providerOrderId(object.metadata ?? null, object.metadata?.actv_flow === 'elements' ? 'online' : 'terminal')
    : null;
  if ((isCheckout || isIntent) && !orderId) return { received: true, ignored: true };
  const record = {
    account_id: account,
    live_mode: event.livemode,
    event_id: event.id,
    event_type: event.type,
    object_id: object.id,
    order_id: orderId,
  };
  const result = await recordEvent(record);
  if (result.processed) return { received: true, duplicate: true };
  const runtime = (globalThis as BackgroundGlobal).EdgeRuntime;
  // Both dispatch modes compete for the same durable event. Never apply
  // an unclaimed payload or finish somebody else's retry by event ID.
  const work = processReceivedEvent(stripe, record);
  if (runtime?.waitUntil) {
    runtime.waitUntil(work.catch((error) => {
      console.error(JSON.stringify({ component: 'actv-stripe-webhook', code: stripeErrorCode(error) }));
    }));
    return { received: true, queued: true };
  }
  await work;
  return { received: true };
});

const server = { fetch: webhookHandler };
export default server;
