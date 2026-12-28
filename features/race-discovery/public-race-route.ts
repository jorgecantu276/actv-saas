type CatalogEnvironment = Record<string, string | undefined>;

/** Distinguish an explicitly absent public race from a failed availability check. */
export type PublicRaceMetadata = {slug:string;name:string;date?:string;distance?:string;venue?:string;image_url?:string};
type PublicRaceLookup = {kind:'missing'} | {kind:'unavailable'} | {kind:'found';race:PublicRaceMetadata | null};
export const publicRaceHeader = 'x-actv-public-race-metadata';

export async function publicEditionStatus(key: string, env: CatalogEnvironment = process.env, request: typeof fetch = fetch) {
  const match = /^(comunidad|evento)-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(key);
  if (!match) return 'missing';
  const [, kind, id] = match;
  const origin = env.NEXT_PUBLIC_SUPABASE_URL;
  const apiKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !apiKey) return 'unavailable';
  const community = kind === 'comunidad';
  const rpc = community ? 'actv_public_community_edition_exists' : 'actv_public_event_edition';
  try {
    const res = await request(new URL('/rest/v1/rpc/' + rpc, origin), {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000),
      headers: { apikey: apiKey, authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(community ? { p_id: id } : { p_event_id: id, p_live_mode: env.ACTV_PUBLIC_RACE_MODE === 'live' }),
    });
    if (!res.ok) return 'unavailable';
    const value = await res.json();
    if (community) {
      if (typeof value !== 'boolean') return 'unavailable';
      return value ? 'found' : 'missing';
    }
    if (value === null) return 'missing';
    return value.event_id === id && typeof value.name === 'string' ? 'found' : 'unavailable';
  } catch { return 'unavailable'; }
}

export async function publicRaceLookup(slug: string, env: CatalogEnvironment = process.env, request: typeof fetch = fetch): Promise<PublicRaceLookup> {
  const origin = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!origin || !key || !slug || slug.length > 160) return {kind:'unavailable'};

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
    if (!response.ok) return {kind:'unavailable'};
    const value = await response.json();
    if (value === null) return {kind:'missing'};
    if (typeof value !== 'object' || Array.isArray(value)) return {kind:'unavailable'};
    if (typeof value.name !== 'string' || value.slug !== slug) return {kind:'found',race:null};
    const race: PublicRaceMetadata = { slug, name:value.name.slice(0,180) };
    for (const key of ['date','distance','venue','image_url'] as const) {
      if (typeof value[key] === 'string') race[key] = value[key].slice(0,400);
    }
    return {kind:'found',race};
  } catch {
    return {kind:'unavailable'};
  }
}

export async function publicRaceIsMissing(slug: string, env?: CatalogEnvironment, request?: typeof fetch) {
  return (await publicRaceLookup(slug, env, request)).kind === 'missing';
}

/** Pass only bounded public metadata through the current request. */
export function encodePublicRaceMetadata(lookup: PublicRaceLookup) {
  const race = lookup.kind === 'found' ? lookup.race : null;
  const encoded = encodeURIComponent(JSON.stringify(race));
  return encoded.length <= 4000 ? encoded : 'null';
}

export function decodePublicRaceMetadata(value: string | null, slug: string): PublicRaceMetadata | null {
  if (!value || value.length > 4000) return null;
  try {
    const race = JSON.parse(decodeURIComponent(value)) as PublicRaceMetadata | null;
    return race?.slug === slug && typeof race.name === 'string' ? race : null;
  } catch { return null; }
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
