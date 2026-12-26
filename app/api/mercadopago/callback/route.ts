import { NextRequest, NextResponse } from 'next/server';
import { mercadoPagoAppOrigin } from '../../../../features/payments/mercado-pago-app-origin';

import { oauthCookieName, oauthCookieOptions } from '../../../../features/payments/mercado-pago-oauth-cookies';

export const dynamic = 'force-dynamic';
export async function GET(request: NextRequest) {
  const appOrigin = mercadoPagoAppOrigin(request.url);
  if (!appOrigin) return new NextResponse(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  const result = new URL('/organizadores', appOrigin);
  result.searchParams.set('mercadopago', 'error');
  const state = request.nextUrl.searchParams.getAll('state');
  const code = request.nextUrl.searchParams.getAll('code');
  const cookieName = oauthCookieName(state);
  const browserSecret = cookieName ? request.cookies.get(cookieName)?.value : undefined;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL, apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (state.length === 1 && code.length === 1 && browserSecret && base && apikey) {
    try {
      const upstream = await fetch(new URL('/functions/v1/actv-mercadopago-connect', base), { method: 'POST',
        headers: { apikey, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'complete', state: state[0], code: code[0], browserSecret }),
        cache: 'no-store', signal: AbortSignal.timeout(20000) });
      const body = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        const code = typeof body?.error === 'string' && /^(?:mercadopago_[a-z_]+|invalid_oauth_return|payment_operation_unavailable)$/.test(body.error)
          ? body.error : 'unavailable';
        console.warn(JSON.stringify({ component: 'mercadopago-oauth-callback', status: upstream.status, code }));
      }
      if (upstream.ok && body?.connected === true && typeof body.eventId === 'string' &&
        /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.eventId)) {
        result.searchParams.set('mercadopago', 'conectado');
        result.searchParams.set('evento', body.eventId);
      }
    } catch { /* A failed or ambiguous exchange requires a fresh authorization. */ }
  }
  const response = NextResponse.redirect(result, 303);
  if (cookieName && browserSecret) response.cookies.set(cookieName, '', { ...oauthCookieOptions, maxAge: 0 });
  response.headers.set('cache-control', 'no-store');
  response.headers.set('referrer-policy', 'no-referrer');
  response.headers.set('x-robots-tag', 'noindex');
  return response;
}
