import { body, buyerEmail, db, field, handler, HttpError, liveMode, rpc, uuid } from '../_shared/http.ts';
import { syntheticAdmission, verifyPublicAdmission } from '../_shared/public-admission.ts';
import { mercadoPagoAvailableForEvent } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';
import { handleMercadoPagoDirect, resumeMercadoPago, startMercadoPago } from '../_shared/payments/mercado-pago/mercado-pago-actions.ts';
import { handleStripeElements, resumeStripe, startStripeCheckout } from '../_shared/payments/stripe/stripe-elements-actions.ts';
import { stripeElementsAvailable } from '../_shared/payments/stripe/stripe.ts';
import { getOrder, requireOnlineProvider } from '../_shared/registration/orders.ts';
import { guestCheckoutStatus, onlineStatus, type PublicRaceInfo } from '../_shared/registration/online-status.ts';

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
    const id = uuid(input.orderId);
    // Return/sync can change payment state. Only preload read-only status.
    const order = input.action === 'status' && input.paymentId === undefined
      ? await guestCheckoutStatus(id, statusToken)
      : await getOrder(id, statusToken, null);
    const provider = requireOnlineProvider(order);
    return provider === 'mercadopago' ? resumeMercadoPago(order, input) : resumeStripe(order, input.action === 'resume');
  }
  if (input.action !== 'start') throw new HttpError(400, 'invalid_action');
  const email = buyerEmail(input.buyerEmail);
  if (input.provider === 'mercadopago') return startMercadoPago(input, email);
  if (input.provider !== undefined && input.provider !== 'stripe') throw new HttpError(400, 'invalid_provider');
  return startStripeCheckout(input, email);
}, true);

const server = { fetch: checkoutHandler };
export default server;
