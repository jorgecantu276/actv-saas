import 'server-only';
import { type RegistrationExpectation, type RegistrationVerification, registrationVerifierForRender, registrationClosed, registrationFromEvent, registrationUnverified } from '@/features/registration/public-registration-policy';

export async function verifyPublicRegistration(expected: { eventId: string; slug: string; date: string }) {
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !key) return registrationUnverified;

  try {
    const response = await fetch(new URL('/functions/v1/actv-checkout', origin), {
      method: 'POST',
      headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'event', slug: expected.slug }),
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) {
      if (response.status === 404) {
        const body = await response.json();
        if (body?.error === 'event_not_found') return registrationClosed;
      }
      return registrationUnverified;
    }
    const payload = await response.json();
    return registrationFromEvent(payload?.event, expected);
  } catch {
    return registrationUnverified;
  }
}

// Keep the first two results independently streamable. Group subsequent checks
// from the same render without sharing availability across requests or users.
export function calendarVerifier() {
  type Pending = { expected: RegistrationExpectation; resolve: (value: RegistrationVerification) => void };
  let queue: Pending[] = [];
  let count = 0;
  async function flush() {
    const batch = queue;
    queue = [];
    const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!origin || !key || batch.length === 1) {
      for (const item of batch) item.resolve(await verifyPublicRegistration(item.expected));
      return;
    }
    try {
      const response = await fetch(new URL('/functions/v1/actv-checkout', origin), {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(4500),
        headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'events', slugs: batch.map(item => item.expected.slug) }),
      });
      if (!response.ok) throw new Error('Unavailable');
      const { events } = await response.json();
      if (!Array.isArray(events) || events.length !== batch.length) throw new Error('Incomplete response');
      batch.forEach(({ expected, resolve }, index) => {
        const event = events[index];
        resolve(event?.closed ? registrationClosed : registrationFromEvent(event, expected));
      });
    } catch {
      for (const item of batch) item.resolve(registrationUnverified);
    }
  }
  return registrationVerifierForRender(expected => {
    if (++count <= 2) return verifyPublicRegistration(expected);
    return new Promise<RegistrationVerification>(resolve => {
      if (!queue.length) queueMicrotask(() => { if (queue.length) void flush(); });
      queue.push({ expected, resolve });
      if (queue.length === 6) void flush();
    });
  });
}
