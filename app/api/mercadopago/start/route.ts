import { NextRequest, NextResponse } from 'next/server';
import { BodyTooLarge, boundedJson } from '@/shared/http/bounded-json';
import { mercadoPagoAppOrigin } from '../../../../features/payments/mercado-pago-app-origin';

import { oauthCookieCount, oauthCookieName, oauthCookieOptions } from '../../../../features/payments/mercado-pago-oauth-cookies';

export const dynamic = 'force-dynamic';
export async function POST(request: NextRequest) {
  const appOrigin = mercadoPagoAppOrigin(request.url);
  if (!appOrigin) return new Response(null, { status: 503 });
  if (request.headers.get('origin') !== appOrigin) return new Response(null, { status: 403 });
  if (oauthCookieCount(request.cookies.getAll().map(cookie => cookie.name)) >= 6) return new Response(null, { status: 429 });
  const authorization = request.headers.get('authorization');
  let input: { eventId?: unknown } | null;
  try {
    input = await boundedJson(request, 4096) as typeof input;
  } catch (error) {
    return new Response(null, { status: error instanceof BodyTooLarge ? 413 : 400 });
  }
  if (!authorization?.match(/^Bearer\s+\S+$/i) || typeof input?.eventId !== 'string' ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(input.eventId)) return new Response(null, { status: 400 });
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!base || !apikey) return new Response(null, { status: 503 });
  let upstream: Response;
  try {
    upstream = await fetch(new URL('/functions/v1/actv-mercadopago-connect', base), { method: 'POST',
      headers: { authorization, apikey, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'start', eventId: input.eventId }), cache: 'no-store', signal: AbortSignal.timeout(15000) });
  } catch { return new Response(null, { status: 503 }); }
  if (!upstream.ok) return new Response(null, { status: upstream.status });
  const result = await upstream.json().catch(() => null);
  const destination = typeof result?.authorizationUrl === 'string' ? URL.parse(result.authorizationUrl) : null;
  if (destination?.origin !== 'https://auth.mercadopago.com.mx' || destination.pathname !== '/authorization' ||
    typeof result?.browserSecret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.browserSecret)) return new Response(null, { status: 502 });
  const cookieName = oauthCookieName(destination.searchParams.getAll('state'));
  if (!cookieName) return new Response(null, { status: 502 });
  const response = NextResponse.json({ authorizationUrl: destination.href }, { headers: { 'cache-control': 'no-store' } });
  response.cookies.set(cookieName, result.browserSecret, oauthCookieOptions);
  return response;
}
