import 'server-only';
import { registrationClosed, registrationFromEvent, registrationUnverified } from '@/features/registration/public-registration-policy';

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
