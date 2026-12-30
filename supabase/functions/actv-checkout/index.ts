import { body, buyerEmail, db, field, handler, HttpError, liveMode, rpc, uuid } from '../_shared/http.ts';
import { syntheticAdmission, verifyPublicAdmission } from '../_shared/public-admission.ts';
import {
  mercadoPagoEnabled,
  startMercadoPagoCheckout,
  syncMercadoPagoCheckout,
} from '../_shared/payments/mercado-pago/mercado-pago-checkout.ts';
import { mercadoPagoAvailableForEvent, readMercadoPagoDirect } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';
import { handleMercadoPagoDirect } from '../_shared/payments/mercado-pago/mercado-pago-actions.ts';
import { handleStripeElements } from '../_shared/payments/stripe/stripe-elements-actions.ts';
import {
  checkoutReservationFailure,
  createOrder,
  getOrder,
  type Order,
  orderResult,
  parseItems,
  providerContext,
} from '../_shared/registration/orders.ts';
import {
  attachProvider,
  createCheckoutSession,
  elementsPublishableKey,
  stripeElementsAvailable,
  objectId,
  type Stripe,
  stripeClient,
  stripeOptions,
  stripeRedirect,
  syncCheckout,
  syncElementsIntent,
} from '../_shared/payments/stripe/stripe.ts';

interface Catalog {
  event_id: string;
  slug: string;
  name: string;
  date: string;
  description: string | null;
  available: number | null;
  currency: string;
  live_mode?: boolean;
  payment_providers?: ('stripe' | 'mercadopago')[];
  packages: Array<{ package: number; name: string; amount: number; currency?: string }>;
  registration_policy?: Record<string, unknown>;
  online_relay_size?: number | null;
}

type PublicRaceInfo = {
  slug: string;
  name: string;
  date: string;
  distance: string | null;
  description: string | null;
  image_url: string | null;
  venue: string | null;
  start_time: string | null;
  pickup_details: string | null;
  phase: 'scheduled' | 'postponed' | 'cancelled';
  sales_paused: boolean;
  public_message: string;
};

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

type GuestParticipant = { folio: string; name: string | null; package_name: string | null };

async function onlineStatus(order: Order, checkoutUrl?: string, includeReceipt = false) {
  const { registrations, ...summary } = orderResult(order);
  const result = {
    ...summary,
    resumeInApp: Boolean(order.stripe_elements || order.mercadopago_direct),
    paymentNeedsReview: order.state === 'pending' && Date.parse(order.expires_at) <= Date.now(),
  };
  if (!order.event_id) return { ...result, checkoutUrl };

  // The order has already been authorized by its private status token.
  const database = db();
  const receiptRequest = includeReceipt && order.state !== 'pending' && order.state !== 'closed'
    ? Promise.resolve(database.rpc('actv_guest_payment_receipt', {
        p_order_id: order.order_id, p_status_token: order.status_token, p_live_mode: liveMode(),
      }).abortSignal(AbortSignal.timeout(2500)))
    : null;
  const metadata = await database.rpc('actv_guest_race_info', { p_event_id: order.event_id })
    .abortSignal(AbortSignal.timeout(2500));
  let race = metadata.data as PublicRaceInfo | { name: string; date: string; distance: string | null } | null;
  if (!race) {
    const { data } = await database.from('eventos').select('nombre_carrera,fecha,distancia')
      .eq('id', order.event_id).abortSignal(AbortSignal.timeout(2000)).maybeSingle();
    race = data?.nombre_carrera ? { name: data.nombre_carrera, date: data.fecha, distance: data.distancia } : null;
  }
  let participants;
  if (registrations.length > 1) {
    const { data } = await database.rpc('actv_guest_order_participants', {
      p_order_id: order.order_id,
      p_status_token: order.status_token,
    }).abortSignal(AbortSignal.timeout(2000));
    const snapshots = new Map((Array.isArray(data) ? data as GuestParticipant[] : []).map(row => [row.folio, row]));
    participants = registrations.map((registration) => {
      const snapshot = snapshots.get(registration.folio_asignado);
      return {
        folio: registration.folio_asignado,
        name: snapshot?.name ?? '',
        packageName: snapshot?.package_name ?? registration.paquete_comprado,
      };
    });
  }
  const receipt = receiptRequest ? await receiptRequest : null;
  return { ...result, race: race ?? undefined, admissionStatusKnown: Boolean(metadata.data), participants, checkoutUrl,
    ...(receipt && { receipt: receipt.data ?? undefined, receiptUnavailable: Boolean(receipt.error) }) };
}

// Send folios without exposing registration records in the checkout response.
function checkoutSummary(order: Order) {
  const { orderId, provider, status, amount, currency, folios } = orderResult(order);
  return { orderId, provider, status, amount, currency, folios };
}

async function publicEvent(catalog: Catalog | null, information: PublicRaceInfo | null, mode: boolean) {
  if (!information || (typeof catalog?.live_mode === 'boolean' && catalog.live_mode !== mode)) {
    throw new HttpError(404, 'event_not_found');
  }
  if (!catalog || information.sales_paused || information.phase === 'cancelled') {
    return { event: { ...information, id: '', available: 0, paymentProviders: [], options: [] } };
  }
  if (catalog.live_mode !== mode) throw new HttpError(503, 'race_information_unavailable');
  const { event_id, name, date, description, available, currency, packages } = catalog;
  const availableProviders = catalog.payment_providers ?? ['stripe'];
  const mercadoPagoAvailable = availableProviders.includes('mercadopago') &&
    await mercadoPagoAvailableForEvent(event_id).catch(() => false);
  return {
    event: {
      ...information,
      id: event_id,
      slug: catalog.slug,
      name,
      date,
      description,
      available,
      registrationPolicy: catalog.registration_policy,
      onlineRelaySize: catalog.online_relay_size ?? null,
      stripeElementsAvailable: stripeElementsAvailable(),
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

export const checkoutHandler = handler('actv-checkout', async (request) => {
  const input = await body(request);
  if (['start', 'reserve_elements', 'reserve_mp'].includes(String(input.action)) &&
      !syntheticAdmission(Deno.env.get('ACTV_STRIPE_MODE'), Deno.env.get('ACTV_APP_URL'), Deno.env.get('SUPABASE_URL'))) {
    const admission = await verifyPublicAdmission({ token: input.challengeToken, secret: Deno.env.get('ACTV_TURNSTILE_SECRET_KEY'),
      origin: Deno.env.get('ACTV_APP_URL'), mode: Deno.env.get('ACTV_STRIPE_MODE'), backend: Deno.env.get('SUPABASE_URL'), action: 'checkout',
      consume: digest => rpc<boolean>('actv_consume_public_admission', { p_digest: digest }) });
    if (admission !== 'verified') throw new HttpError(admission === 'challenge_required' ? 403 : 503, admission);
  }
  if (input.action === 'events') {
    if (!Array.isArray(input.slugs) || !input.slugs.length || input.slugs.length > 6) {
      throw new HttpError(400, 'invalid_events');
    }
    const slugs = input.slugs.map(slug => field(slug, 160));
    const mode = liveMode();
    const rows = await rpc<Array<{catalog: Catalog | null; information: PublicRaceInfo | null}>>(
      'actv_catalog_batch', { p_slugs: slugs, p_live_mode: mode },
    );
    if (rows?.length !== slugs.length) throw new HttpError(503, 'race_information_unavailable');
    const events = await Promise.all(rows.map(async ({catalog, information}) => {
      try {
        const { event } = await publicEvent(catalog, information, mode);
        // Only return fields needed by the purchase-link verifier.
        const { id, date, phase, sales_paused, available, paymentProviders, options } = event;
        return { id, date, phase, sales_paused, available, paymentProviders,
          options: options.length ? [true] : [],
          onlineRelaySize: 'onlineRelaySize' in event ? event.onlineRelaySize : null,
          stripeElementsAvailable: 'stripeElementsAvailable' in event && event.stripeElementsAvailable };
      } catch (error) {
        return error instanceof HttpError && error.status === 404 ? { closed: true } : null;
      }
    }));
    return { events };
  }
  if (input.action === 'event') {
    const slug = field(input.slug, 160);
    const mode = liveMode();
    const [catalog, metadata] = await Promise.all([
      rpc<Catalog | null>('actv_catalog', { p_slug: slug }),
      db().rpc('actv_public_race_info', { p_slug: slug, p_live_mode: mode }).abortSignal(AbortSignal.timeout(2500)),
    ]);
    if (metadata.error) throw new HttpError(503, 'race_information_unavailable');
    const information = metadata.data as PublicRaceInfo | null;
    return publicEvent(catalog, information, mode);
  }
  if (typeof input.action === 'string' &&
    ['reserve_mp', 'recover_mp', 'open_mp', 'submit_mp', 'cancel_mp'].includes(input.action)) {
    return handleMercadoPagoDirect(input, onlineStatus);
  }
  if (typeof input.action === 'string' &&
    ['reserve_elements', 'recover_elements', 'open_elements', 'cancel_elements'].includes(input.action)) {
    return handleStripeElements(input, onlineStatus);
  }

  if (input.action === 'status' || input.action === 'resume') {
    const statusToken = uuid(input.orderToken);
    let order = await getOrder(uuid(input.orderId), statusToken, null);
    if (order.channel !== 'online' || order.live_mode !== liveMode()) throw new HttpError(404, 'record_not_found');
    if (order.stripe_elements) {
      if (order.state === 'pending' && (order.provider_payment_id || Date.parse(order.expires_at) <= Date.now()) &&
        await rpc<boolean>('actv_claim_stripe_elements_check', { p_order_id: order.order_id })) {
        const account = providerContext(order, 'online');
        const current = await syncElementsIntent(stripeClient(), account, order);
        const stripeRetryAllowed = current.order.state === 'pending' &&
          current.intent?.status === 'requires_payment_method' && !!current.intent.last_payment_error;
        return { ...await onlineStatus(current.order, undefined, true), stripeRetryAllowed };
      }
      return onlineStatus(order, undefined, true);
    }
    if (order.provider === 'mercadopago') {
      if (order.state === 'pending') {
        const directOrder = await readMercadoPagoDirect(order.order_id, statusToken);
        if (directOrder) return onlineStatus(directOrder, undefined, true);
      }
      if (
        order.state === 'pending' && typeof input.paymentId === 'string' &&
        /^[1-9]\d{0,18}$/.test(input.paymentId)
      ) {
        order = await syncMercadoPagoCheckout(order, input.paymentId);
      }
      if (input.action === 'resume' && order.state === 'pending') {
        return onlineStatus(order, (await startMercadoPagoCheckout(order))?.checkoutUrl);
      }
      return onlineStatus(order, undefined, true);
    }
    if (input.action === 'resume' && order.state === 'pending') {
      const account = providerContext(order, 'online');
      const stripe = stripeClient();
      const sessionId = order.provider_session_id ?? await createBoundCheckout(stripe, order, account);
      const current = await refreshCheckout(stripe, order, account, sessionId);
      return onlineStatus(current.order, current.checkoutUrl, true);
    }
    return onlineStatus(order, undefined, true);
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
    }, checkoutReservationFailure);
    return {
      ...checkoutSummary(order),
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
  if (order.state !== 'pending') return { ...checkoutSummary(order), orderToken: order.status_token };

  const sessionId = order.provider_session_id ?? await createBoundCheckout(stripe, order, account);
  const current = await refreshCheckout(stripe, order, account, sessionId);
  return { ...checkoutSummary(current.order), orderToken: order.status_token, checkoutUrl: current.checkoutUrl };
}, true);

const server = { fetch: checkoutHandler };
export default server;
