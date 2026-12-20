// Shared by the Next handlers and Edge checkout. No provider token is logged.
export type AdmissionResult = 'verified' | 'challenge_required' | 'challenge_unavailable';

export function syntheticAdmission(mode: string | undefined, origin: string | undefined, backend: string | undefined) {
  const syntheticHost = (value: string | undefined) => {
    const hostname = value ? URL.parse(value)?.hostname : undefined;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname?.endsWith('.invalid') === true;
  };
  return mode === 'test' && syntheticHost(origin) && syntheticHost(backend);
}

export async function verifyPublicAdmission({ token, secret, origin, action, consume, fetcher = fetch }: {
  token: unknown; secret: string | undefined; origin: string | undefined; action: 'checkout' | 'quote' | 'whatsapp';
  consume: (digest: string) => Promise<boolean>; fetcher?: typeof fetch;
}): Promise<AdmissionResult> {
  const hostname = origin ? URL.parse(origin)?.hostname : undefined;
  if (!secret || !hostname || /^[123]x0{10,}/.test(secret)) return 'challenge_unavailable';
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) return 'challenge_required';
  try {
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token }), redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return 'challenge_unavailable';
    const result = await response.json();
    if (result?.success !== true || result.hostname !== hostname || result.action !== action) return 'challenge_required';
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
    const digest = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
    return await consume(digest) ? 'verified' : 'challenge_required';
  } catch { return 'challenge_unavailable'; }
}
