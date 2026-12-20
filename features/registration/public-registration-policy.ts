export type RegistrationVerification = { purchaseUrl: string | null; verificationUnavailable: boolean };
export type RegistrationExpectation = { eventId: string; slug: string; date: string };

/** Reuse the exact verification only within one schedule render. Never cache
 * the result across requests or share evidence between race editions. */
export function registrationVerifierForRender(verify: (expected: RegistrationExpectation) => Promise<RegistrationVerification>) {
  const issued = new Map<string, Promise<RegistrationVerification>>();
  return (expected: RegistrationExpectation) => {
    const key = JSON.stringify([expected.eventId, expected.slug, expected.date]);
    const prior = issued.get(key);
    if (prior) return prior;
    const result = verify(expected);
    issued.set(key, result);
    return result;
  };
}

export const registrationClosed: RegistrationVerification = { purchaseUrl: null, verificationUnavailable: false };
export const registrationUnverified: RegistrationVerification = { purchaseUrl: null, verificationUnavailable: true };

// The customer must be able to register through at least one usable provider,
// with enough remaining capacity for the configured registration format.
export function registrationFromEvent(event: unknown, expected: RegistrationExpectation): RegistrationVerification {
  if (!event || typeof event !== 'object') return registrationUnverified;
  const e = event as Record<string, unknown>;
  if (e.date !== expected.date || !['scheduled', 'postponed', 'cancelled'].includes(String(e.phase))) return registrationUnverified;
  // The checkout endpoint deliberately returns an empty id for closed events.
  if (e.sales_paused === true || e.phase !== 'scheduled') return (e.id === expected.eventId || e.id === '') ? registrationClosed : registrationUnverified;
  if (e.id !== expected.eventId) {
    return e.id === '' && e.available === 0 && Array.isArray(e.options) && e.options.length === 0 ? registrationClosed : registrationUnverified;
  }
  const relaySize = e.onlineRelaySize ?? 1;
  if (typeof relaySize !== 'number' || !Number.isInteger(relaySize) || relaySize < (e.onlineRelaySize == null ? 1 : 2) || relaySize > 20 ||
      !Array.isArray(e.options) || !Array.isArray(e.paymentProviders)) return registrationUnverified;
  if (e.available !== null && (typeof e.available !== 'number' || !Number.isFinite(e.available) || e.available < 0)) return registrationUnverified;
  if (typeof e.available === 'number' && e.available < relaySize) return registrationClosed;
  const usableProvider = e.paymentProviders.some(provider => provider === 'mercadopago' || (provider === 'stripe' && e.stripeElementsAvailable !== false));
  if (!e.options.length || !usableProvider) return registrationClosed;
  return { purchaseUrl: '/carreras/' + encodeURIComponent(expected.slug) + '#registration-options', verificationUnavailable: false };
}
