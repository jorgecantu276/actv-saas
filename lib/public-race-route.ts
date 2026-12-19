type CatalogEnvironment = Record<string, string | undefined>;

/** Distinguish an explicitly absent public race from a failed availability check. */
export async function publicRaceIsMissing(slug: string, env: CatalogEnvironment = process.env, request: typeof fetch = fetch) {
  const origin = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !key || !slug || slug.length > 160) return false;

  try {
    const response = await request(new URL('/rest/v1/rpc/actv_public_race_info', origin), {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ p_slug: slug, p_live_mode: env.ACTV_PUBLIC_RACE_MODE === 'live' }),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    // Null is the public projection's explicit absence result. A transport error,
    // unexpected response, or outage must leave the existing retry experience available.
    return response.ok && await response.json() === null;
  } catch {
    return false;
  }
}

export function missingPublicRaceResponse(method = 'GET') {
  // A direct response preserves the actual HTTP status before Next's root
  // loading boundary starts streaming. No customer or request data is echoed.
  return new Response(method === 'HEAD' ? null : `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Carrera no disponible | ACTV</title><link rel="icon" href="/icon-public.png"><link rel="stylesheet" href="/actv-race-not-found.css"></head><body><header><a href="/inicio" aria-label="Inicio de ACTV"><img src="/icon-public.png" width="64" height="64" alt="ACTV"></a><nav aria-label="Navegación principal"><a href="/inicio">Inicio</a><a href="/carreras">Calendario</a><a href="/mi-actv">Mi ACTV</a></nav></header><main><h1>Carrera no disponible</h1><p>Esta ficha no existe o ya no está publicada para inscripción en línea.</p><div class="actions"><a class="primary" href="/carreras">Consultar calendario</a><a href="/mi-actv?pedidos=1#pedidos">Consultar mis pedidos</a><a href="/registro/estado">Recuperar un folio</a></div></main><footer><a href="/inicio">ACTV · Matamoros, Tamaulipas</a><a href="/privacidad">Aviso de privacidad</a></footer></body></html>`, {
    status: 404,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff',
    },
  });
}
