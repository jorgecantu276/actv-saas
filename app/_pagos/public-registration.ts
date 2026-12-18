import 'server-only';

export async function verifyPublicRegistration({ eventId, slug, date }: {
  eventId: string;
  slug: string;
  date: string;
}) {
  const origin = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !key) return null;

  try {
    const response = await fetch(new URL('/functions/v1/actv-checkout', origin), {
      method: 'POST',
      headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'event', slug }),
      cache: 'no-store',
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return null;
    const { event } = await response.json();
    if (event?.id !== eventId || event.date !== date || event.phase !== 'scheduled' || event.sales_paused ||
        !(event.available > 0) || !Array.isArray(event.options) || event.options.length === 0 ||
        !Array.isArray(event.paymentProviders) || event.paymentProviders.length === 0) return null;
    return '/carreras/' + encodeURIComponent(slug) + '#registration-options';
  } catch {
    return null;
  }
}
