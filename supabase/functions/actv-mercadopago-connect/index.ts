import { body, handler, HttpError, operator, rpc, uuid } from '../_shared/http.ts';
import { createOAuthProof, decryptOAuthSecret, encryptOAuthSecret, oauthHash, oauthRandom } from '../_shared/payments/mercado-pago/mercado-pago-oauth-crypto.ts';
import { exchangeOAuthToken, oauthConfig, sealTokens } from '../_shared/payments/mercado-pago/mercado-pago-oauth.ts';
import { verifyMercadoPagoTestSeller } from '../_shared/payments/mercado-pago/mercado-pago.ts';

type Context = { organizer_id: string; live_mode: boolean };
type State = { organizer_id: string; event_id: string; operator_id: string; generation: string; verifier_ciphertext: string };

export const mercadoPagoConnectHandler = handler('actv-mercadopago-connect', async request => {
  const input = await body(request);
  const config = oauthConfig();
  if (input.action === 'start') {
    const actor = await operator(request);
    const event = uuid(input.eventId);
    const context = await rpc<Context>('actv_organizer', { p_operator: actor, p_event_id: event });
    if (context.live_mode) throw new HttpError(409, 'payment_mode_mismatch');
    const proof = await createOAuthProof();
    const browser = oauthRandom();
    const verifier = await encryptOAuthSecret(proof.verifier, config.key, context.organizer_id, false);
    await rpc('actv_mp_oauth_begin', { p_operator: actor, p_event_id: event, p_live_mode: false,
      p_state_hash: proof.stateHash, p_browser_hash: await oauthHash(browser), p_verifier_ciphertext: verifier });
    const url = new URL('https://auth.mercadopago.com.mx/authorization');
    url.search = new URLSearchParams({ response_type: 'code', client_id: config.clientId, platform_id: 'mp',
      redirect_uri: config.redirect, state: proof.state, code_challenge: proof.challenge, code_challenge_method: 'S256' }).toString();
    return { authorizationUrl: url.href, browserSecret: browser };
  }
  if (input.action === 'complete') {
    if (typeof input.state !== 'string' || typeof input.browserSecret !== 'string' ||
      typeof input.code !== 'string' || !/^[A-Za-z0-9_-]{8,512}$/.test(input.code)) throw new HttpError(400, 'invalid_oauth_return');
    let stateHash: string, browserHash: string;
    try { [stateHash, browserHash] = await Promise.all([oauthHash(input.state), oauthHash(input.browserSecret)]); }
    catch { throw new HttpError(400, 'invalid_oauth_return'); }
    const state = await rpc<State | null>('actv_mp_oauth_consume', {
      p_state_hash: stateHash, p_browser_hash: browserHash, p_live_mode: false,
    });
    if (!state) throw new HttpError(400, 'invalid_oauth_return');
    const verifier = await decryptOAuthSecret(state.verifier_ciphertext, config.key, state.organizer_id, false);
    const token = await exchangeOAuthToken({ grant_type: 'authorization_code', code: input.code,
      code_verifier: verifier, redirect_uri: config.redirect });
    await verifyMercadoPagoTestSeller(token.access, token.collector);
    const sealed = await sealTokens(token, state.organizer_id);
    await rpc('actv_mp_oauth_save', { p_operator: state.operator_id, p_event_id: state.event_id,
      p_organizer: state.organizer_id, p_live_mode: false, p_collector: token.collector,
      p_generation: state.generation,
      p_public_key: token.publicKey, p_access: sealed.access, p_refresh: sealed.refresh, p_expires_at: token.expiresAt });
    return { connected: true, eventId: state.event_id };
  }
  throw new HttpError(400, 'invalid_action');
}, true);

export default { fetch: mercadoPagoConnectHandler };
