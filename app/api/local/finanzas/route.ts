import staging from '../../../../ops/staging-target.json' with { type: 'json' };

const backend = 'https://' + staging.supabaseProjectRef + '.supabase.co';
const reads = new Set(['list', 'find', 'detail', 'outflows']);
const headers = { 'Cache-Control': 'private, no-store' };

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

// The hosted function only accepts its published web origins. For the local
// preview, send the staff member's own bearer token to the same operator checks.
export async function POST(request: Request) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (process.env.NODE_ENV !== 'development' || process.env.ACTV_PUBLIC_RACE_MODE !== 'test' ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== backend || !key || !staging.syntheticOnly ||
      staging.environment !== 'staging' || staging.stripeMode !== 'test') {
    return failure(404, 'unavailable');
  }

  const host = request.headers.get('host');
  if (!host || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ||
      request.headers.get('origin') !== 'http://' + host) return failure(403, 'origin_denied');
  const authorization = request.headers.get('authorization');
  if (!authorization || !/^Bearer \S+$/i.test(authorization)) return failure(401, 'sign_in_required');
  const size = Number(request.headers.get('content-length'));
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' ||
      !Number.isSafeInteger(size) || size < 1 || size > 32_768) return failure(400, 'invalid_request');

  const input = await request.json().catch(() => null);
  if (!input || !reads.has(input.action)) return failure(400, 'invalid_request');

  try {
    const response = await fetch(backend + '/functions/v1/actv-admin-payments', {
      method: 'POST',
      headers: { authorization, apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(25000)]),
    });
    if (!response.headers.get('content-type')?.includes('application/json')) return failure(502, 'invalid_response');
    const data = await response.json();
    if (response.ok && (data?.liveMode === true || !data)) return failure(502, 'invalid_response');
    return Response.json(data, { status: response.status, headers });
  } catch {
    return failure(502, 'payments_unavailable');
  }
}
