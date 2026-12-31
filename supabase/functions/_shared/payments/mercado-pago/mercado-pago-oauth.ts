import { servicingMode } from './mercado-pago-mode.ts';
import { appOrigin, env, HttpError, liveMode, rpc } from '../../http.ts';
import { mercadoPagoRequestId, providerId, verifyMercadoPagoTestSeller, requestMercadoPago } from './mercado-pago.ts';
import { decryptOAuthSecret, encryptOAuthSecret, oauthKey } from './mercado-pago-oauth-crypto.ts';

type Credential = { organizer_id: string; collector_id: string; live_mode: boolean; public_key: string;
  access_ciphertext: string; refresh_ciphertext: string; expires_at: string; refresh_claim: string | null };
type Token = { access: string; refresh: string; publicKey: string; collector: string; expiresAt: string };

export function oauthConfig() {
  const mode = servicingMode();
  const prefix = mode ? 'ACTV_MP_LIVE_OAUTH_' : 'ACTV_MP_OAUTH_';
  const clientId = env(prefix + 'CLIENT_ID');
  const clientSecret = env(prefix + 'CLIENT_SECRET');
  const redirect = URL.parse(env(prefix + 'REDIRECT_URL'));
  const key = oauthKey(env(prefix + 'ENCRYPTION_KEY'));
  if (mode && (clientId === Deno.env.get('ACTV_MP_OAUTH_CLIENT_ID') ||
      clientSecret === Deno.env.get('ACTV_MP_OAUTH_CLIENT_SECRET') ||
      env(prefix + 'ENCRYPTION_KEY') === Deno.env.get('ACTV_MP_OAUTH_ENCRYPTION_KEY'))) {
    throw new HttpError(503, 'mercadopago_oauth_configuration');
  }
  if (!/^[1-9][0-9]{0,19}$/.test(clientId) || key.length !== 32 || redirect?.protocol !== 'https:' ||
    redirect.origin !== appOrigin().origin ||
    redirect.username || redirect.password || redirect.search || redirect.hash ||
    redirect.pathname !== '/api/mercadopago/callback') throw new HttpError(503, 'mercadopago_oauth_configuration');
  return { clientId, clientSecret, redirect: redirect.href, key, mode };
}

export async function exchangeOAuthToken(input: Record<string, unknown>, priorPublicKey?: string, organizerId?: string): Promise<Token> {
  const c = oauthConfig();
  let response: Response;
  try {
    response = await fetch('https://api.mercadopago.com/oauth/token', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...input, client_id: c.clientId, client_secret: c.clientSecret, ...(c.mode ? {} : { test_token: 'true' }) }),
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
  } catch { throw new HttpError(503, 'mercadopago_oauth_unavailable'); }
  if (!response.ok) {
    await response.body?.cancel();
    console.warn(JSON.stringify({ component: 'actv-mercadopago-oauth', organizerId, providerStatus: response.status,
      providerRequestId: mercadoPagoRequestId(response.headers) }));
    throw new HttpError(503, 'mercadopago_oauth_unavailable');
  }
  const t = await response.json().catch(() => null);
  const collector = providerId(t?.user_id);
  const publicKey = t?.public_key ?? priorPublicKey;
  // Checkout API test credentials may start with APP_USR. Reject explicit live
  // mode and verify the Mexican test seller before returning credentials.
  if (c.mode ? t?.live_mode !== true : t?.live_mode !== undefined && t.live_mode !== false) throw new HttpError(409, 'mercadopago_oauth_mode_mismatch');
  if (!collector || typeof t.token_type !== 'string' || t.token_type.toLowerCase() !== 'bearer' ||
    typeof t.access_token !== 'string' || t.access_token.length > 8192 || !/^(?:TEST|APP_USR)-[A-Za-z0-9._~+/=-]+$/.test(t.access_token) ||
    typeof t.refresh_token !== 'string' || !/^[A-Za-z0-9._~+/=-]{8,4096}$/.test(t.refresh_token) ||
    typeof publicKey !== 'string' || publicKey.length > 512 || !/^(?:TEST|APP_USR)-[A-Za-z0-9_-]{8,512}$/.test(publicKey) ||
    !Number.isSafeInteger(t.expires_in) || t.expires_in < 600 || t.expires_in > 32_000_000) {
    throw new HttpError(503, 'mercadopago_oauth_invalid_response');
  }
  if (c.mode) {
    if (!t.access_token.startsWith('APP_USR-') || !publicKey.startsWith('APP_USR-')) {
      throw new HttpError(409, 'mercadopago_oauth_mode_mismatch');
    }
    const seller = await requestMercadoPago(t.access_token, '/users/me');
    if (providerId(seller.id) !== collector || seller.country_id !== 'MX' ||
        !Array.isArray(seller.tags) || seller.tags.includes('test_user')) {
      throw new HttpError(409, 'mercadopago_seller_mismatch');
    }
  } else await verifyMercadoPagoTestSeller(t.access_token, collector);
  return { access: t.access_token, refresh: t.refresh_token, publicKey, collector,
    expiresAt: new Date(Date.now() + t.expires_in * 1000).toISOString() };
}

export async function sealTokens(t: Token, organizer: string) {
  const { key } = oauthConfig();
  const [access, refresh] = await Promise.all([t.access, t.refresh].map(v => encryptOAuthSecret(v, key, organizer, liveMode())));
  return { access, refresh };
}

export async function connectedMercadoPago(eventId: string | null, orderId: string | null) {
  const mode = servicingMode();
  let c = await rpc<Credential | null>('actv_mp_oauth_credentials', {
    p_event_id: eventId, p_order_id: orderId, p_live_mode: mode,
  });
  if (!c) return null;
  if (c.live_mode !== mode || !Number.isFinite(Date.parse(c.expires_at))) throw new HttpError(409, 'mercadopago_oauth_mode_mismatch');
  const original = c;
  if (Date.parse(c.expires_at) <= Date.now() + 300_000) {
    c = await rpc<Credential | null>('actv_mp_oauth_claim_refresh', {
      p_organizer: c.organizer_id, p_live_mode: mode, p_collector: c.collector_id,
    });
    if (!c) throw new HttpError(503, 'mercadopago_refresh_pending');
    if (c.live_mode !== mode || c.organizer_id !== original.organizer_id || c.collector_id !== original.collector_id) {
      throw new HttpError(409, 'mercadopago_seller_mismatch');
    }
    if (c.refresh_claim) {
      const refresh = await decryptOAuthSecret(c.refresh_ciphertext, oauthConfig().key, c.organizer_id, mode);
      const t = await exchangeOAuthToken({ grant_type: 'refresh_token', refresh_token: refresh }, c.public_key, c.organizer_id);
      if (t.collector !== c.collector_id) throw new HttpError(409, 'mercadopago_seller_mismatch');
      const sealed = await sealTokens(t, c.organizer_id);
      const saved = await rpc<boolean>('actv_mp_oauth_finish_refresh', {
        p_organizer: c.organizer_id, p_live_mode: mode, p_collector: c.collector_id, p_claim: c.refresh_claim,
        p_access: sealed.access, p_refresh: sealed.refresh, p_public_key: t.publicKey, p_expires_at: t.expiresAt,
      });
      if (!saved) throw new HttpError(503, 'mercadopago_refresh_pending');
      return { accessToken: t.access, collectorId: t.collector, publicKey: t.publicKey };
    }
  }
  return { accessToken: await decryptOAuthSecret(c.access_ciphertext, oauthConfig().key, c.organizer_id, mode),
    collectorId: c.collector_id, publicKey: c.public_key };
}
