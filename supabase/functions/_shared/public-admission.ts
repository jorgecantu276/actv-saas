// Shared by the Next handlers and Edge checkout. No provider token is logged.
export type AdmissionResult = 'verified' | 'challenge_required' | 'challenge_unavailable';

// Public Cloudflare dummy credentials. They are valid only for the enrolled synthetic target.
export const turnstileTestSiteKey = '1x00000000000000000000BB';
export const turnstileTestSecretKey = '1x0000000000000000000000000000000AA';
export function stagingTestAdmission(mode: string | undefined, origin: string | undefined, backend: string | undefined) {
  return mode === 'test' && origin === 'https://staging.actv.mx' && backend === 'https://fwbvbppwixzbearrlsza.supabase.co';
}

export function syntheticAdmission(mode: string | undefined, origin: string | undefined, backend: string | undefined) {
  const syntheticHost = (value: string | undefined) => {
    const hostname = value ? URL.parse(value)?.hostname : undefined;
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname?.endsWith('.invalid') === true;
  };
  return mode === 'test' && syntheticHost(origin) && syntheticHost(backend);
}

export async function verifyPublicAdmission({ token, secret, origin, mode, backend, action, consume, fetcher = fetch }: {
  token: unknown; secret: string | undefined; origin: string | undefined; mode?: string; backend?: string; action: 'checkout' | 'quote' | 'whatsapp';
  consume: (digest: string) => Promise<boolean>; fetcher?: typeof fetch;
}): Promise<AdmissionResult> {
  const hostname = origin ? URL.parse(origin)?.hostname : undefined;
  const testing = secret === turnstileTestSecretKey && stagingTestAdmission(mode, origin, backend);
  if (!secret || !hostname || (/^[123]x0{10,}/.test(secret) && !testing)) return 'challenge_unavailable';
  if (typeof token !== 'string' || token.length < 1 || token.length > 2048) return 'challenge_required';
  if (testing && !/^[A-Za-z0-9_-]+\.DUMMY\.TOKEN\.[A-Za-z0-9_-]+$/.test(token)) return 'challenge_required';
  try {
    const response = await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token }), redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return 'challenge_unavailable';
    const result = await response.json();
    // Cloudflare returns a fixed dummy token and example.com without action in test mode.
    // Repeated dummy submissions must remain usable; no real admission proof is inferred.
    if (testing) return result?.success === true && result.hostname === 'example.com' && result.action === undefined
      ? 'verified' : 'challenge_required';
    if (result?.success !== true || result.hostname !== hostname || result.action !== action) return 'challenge_required';
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
    const digest = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
    return await consume(digest) ? 'verified' : 'challenge_required';
  } catch { return 'challenge_unavailable'; }
}
