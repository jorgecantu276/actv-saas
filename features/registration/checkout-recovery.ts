import { paymentRouteId } from '../payments/actv-payment-paths.ts';
import type { OnlineProvider } from '../payments/payment-api';

export type RequestIdentity = { eventId: string; idempotencyKey: string; provider?: OnlineProvider };
export type RecoveryState = 'loading' | 'ready' | 'storage-unavailable' | 'invalid-record' | 'uncertain';

export function loadReservation(storage: Storage, key: string): { state: RecoveryState; identity?: RequestIdentity } {
  let saved: string | null;
  try {
    saved = storage.getItem(key);
    // Existing identities remain readable after quota exhaustion. Only new
    // reservations require a successful storage write probe.
    if (!saved) {
      const temporaryKey = key + ':storage-probe';
      storage.setItem(temporaryKey, '1');
      storage.removeItem(temporaryKey);
    }
  } catch { return { state: 'storage-unavailable' }; }
  if (!saved) return { state: 'ready' };
  try {
    const identity = JSON.parse(saved) as RequestIdentity;
    if (!paymentRouteId(identity?.eventId) || !paymentRouteId(identity?.idempotencyKey) ||
      (identity.provider !== undefined && identity.provider !== 'stripe' && identity.provider !== 'mercadopago')) {
      return { state: 'invalid-record' };
    }
    return { state: 'ready', identity };
  } catch { return { state: 'invalid-record' }; }
}

export type StripeReturnIdentity = { slug: string; orderId: string; orderToken: string };

function stripeReturnKey(slug: string) {
  return 'actv:stripe-return:' + slug;
}

/** Store the original, already verified ACTV order before Stripe can navigate
 * away. Only the order UUID is part of the provider return URL. */
export function prepareStripeReturn(storage: Storage, origin: string, identity: StripeReturnIdentity): string | null {
  if (!identity.slug || !paymentRouteId(identity.orderId) || !paymentRouteId(identity.orderToken)) return null;
  try {
    const key = stripeReturnKey(identity.slug);
    const record = JSON.stringify(identity);
    storage.setItem(key, record);
    if (storage.getItem(key) !== record) return null;
    const url = new URL('/carreras/' + encodeURIComponent(identity.slug), origin);
    url.searchParams.set('pago', 'retomar');
    url.searchParams.set('orden', identity.orderId);
    return url.href;
  } catch { return null; }
}

export function stripeReturnIdentity(storage: Storage, slug: string, orderId: string): StripeReturnIdentity | null {
  if (!paymentRouteId(orderId)) return null;
  try {
    const record = JSON.parse(storage.getItem(stripeReturnKey(slug)) ?? 'null') as StripeReturnIdentity | null;
    if (record?.slug !== slug || record.orderId !== orderId || !paymentRouteId(record.orderToken)) return null;
    return record;
  } catch { return null; }
}

export function clearStripeReturn(storage: Storage, slug: string) {
  try { storage.removeItem(stripeReturnKey(slug)); } catch { /* Browser storage is unavailable. */ }
}

export function orderReturnCredentials(url: URL, slug: string, storage: () => Storage) {
  const order = paymentRouteId(url.searchParams.get('orden'));
  if (!order || url.searchParams.getAll('orden').length !== 1) return null;
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (fragment.getAll('token').length > 1) return null;
  const suppliedToken = fragment.get('token');
  if (suppliedToken !== null) {
    const token = paymentRouteId(suppliedToken);
    return token ? { orderId: order, orderToken: token, fromStripeReturn: false } : null;
  }
  try {
    const identity = stripeReturnIdentity(storage(), slug, order);
    if (identity) return { orderId: order, orderToken: identity.orderToken, fromStripeReturn: true };
  } catch { /* The original private link is still a valid recovery route. */ }
  return null;
}
