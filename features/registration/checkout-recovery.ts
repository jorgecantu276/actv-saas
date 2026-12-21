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
