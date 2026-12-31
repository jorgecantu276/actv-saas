import assert from 'node:assert/strict';
import { mercadoPagoConnectHandler } from './index.ts';
import { connectedMercadoPago, exchangeOAuthToken } from '../_shared/payments/mercado-pago/mercado-pago-oauth.ts';
import { encryptOAuthSecret } from '../_shared/payments/mercado-pago/mercado-pago-oauth-crypto.ts';
import { reserveMercadoPagoDirect } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';

Deno.test('OAuth links one test organizer and refreshes its rotating token once', async () => {
  const organizer = '11111111-1111-4111-8111-111111111111';
  const event = '22222222-2222-4222-8222-222222222222';
  const actor = '33333333-3333-4333-8333-333333333333';
  const environment: Record<string, string> = { ACTV_STRIPE_MODE: 'test', ACTV_APP_URL: 'https://actv.example',
    ACTV_MP_OAUTH_CLIENT_ID: '8620631659772199', ACTV_MP_OAUTH_CLIENT_SECRET: 'fixture-private',
    ACTV_MP_OAUTH_REDIRECT_URL: 'https://actv.example/api/mercadopago/callback',
    ACTV_MP_OAUTH_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service' };
  const saved = new Map(Object.keys(environment).map(name => [name, Deno.env.get(name)]));
  const original = globalThis.fetch;
  let stored: Record<string, unknown> | null = null;
  let credential: Record<string, unknown> | null = null;
  let exchanges = 0;
  let refreshes = 0;
  let explicitLiveMode = false;
  let sellerTags = ['test_user'];
  let sellerId = 123456;
  try {
    for (const [key, value] of Object.entries(environment)) Deno.env.set(key, value);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.pathname === '/auth/v1/user') return Response.json({ id: actor, aud: 'authenticated' });
      if (url.hostname === 'api.mercadopago.com' && url.pathname === '/oauth/token') {
        const payload = await request.json();
        assert.equal(payload.client_id, environment.ACTV_MP_OAUTH_CLIENT_ID);
        assert.equal(payload.test_token, 'true');
        if (payload.grant_type === 'authorization_code') {
          exchanges++; assert.equal(payload.code, 'fixture-code');
          assert.match(payload.code_verifier, /^[A-Za-z0-9_-]{43}$/);
        } else {
          refreshes++; assert.equal(payload.refresh_token, 'refresh-fixture-one');
        }
        return Response.json({ user_id: 123456, ...(explicitLiveMode ? { live_mode: true } : refreshes ? { live_mode: false } : {}),
          token_type: 'bearer', expires_in: 3600,
          access_token: refreshes ? 'APP_USR-access-two' : 'TEST-access-one',
          refresh_token: refreshes ? 'refresh-fixture-two' : 'refresh-fixture-one',
          public_key: refreshes ? 'APP_USR-public-key-123' : 'TEST-public-key-123' });
      }
      if (url.hostname === 'api.mercadopago.com' && url.pathname === '/users/me') {
        return Response.json({ id: sellerId, country_id: 'MX', tags: sellerTags });
      }
      const data = await request.json();
      switch (url.pathname.split('/').at(-1)) {
        case 'actv_organizer': return Response.json({ organizer_id: organizer, live_mode: false });
        case 'actv_mp_oauth_begin': stored = data; return Response.json(null);
        case 'actv_mp_oauth_consume': {
          if (!stored || data.p_state_hash !== stored.p_state_hash || data.p_browser_hash !== stored.p_browser_hash) return Response.json(null);
          const verifier = stored.p_verifier_ciphertext; stored = null;
          return Response.json({ organizer_id: organizer, event_id: event, operator_id: actor,
            generation: '55555555-5555-4555-8555-555555555555', verifier_ciphertext: verifier });
        }
        case 'actv_mp_oauth_save':
          assert.equal(data.p_organizer, organizer); assert.equal(data.p_collector, '123456');
          assert(!JSON.stringify(data).includes('TEST-access-one')); assert(!JSON.stringify(data).includes('refresh-fixture-one'));
          credential = { organizer_id: organizer, live_mode: false, collector_id: data.p_collector,
            public_key: data.p_public_key, access_ciphertext: data.p_access, refresh_ciphertext: data.p_refresh,
            expires_at: new Date(Date.now() + 60000).toISOString(), refresh_claim: null };
          return Response.json(null);
        case 'actv_mp_oauth_credentials':
          assert.equal(data.p_event_id, event); return Response.json(credential);
        case 'actv_mp_oauth_claim_refresh': return Response.json({ ...credential, refresh_claim: '44444444-4444-4444-8444-444444444444' });
        case 'actv_mp_oauth_finish_refresh':
          assert.equal(data.p_organizer, organizer); assert.equal(data.p_collector, '123456');
          assert(!JSON.stringify(data).includes('refresh-fixture-two')); return Response.json(true);
        default: throw new Error(`Unexpected fixture path ${url.pathname}`);
      }
    };
    const call = (payload: unknown) => mercadoPagoConnectHandler(new Request('https://actv.example/functions', {
      method: 'POST', headers: { authorization: 'Bearer fixture-auth' }, body: JSON.stringify(payload),
    }));
    const started = await (await call({ action: 'start', eventId: event })).json();
    const url = new URL(started.authorizationUrl);
    assert.equal(url.origin, 'https://auth.mercadopago.com.mx');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    const returned = { action: 'complete', state: url.searchParams.get('state'), code: 'fixture-code', browserSecret: started.browserSecret };
    assert.equal((await call({ ...returned, browserSecret: 'A'.repeat(43) })).status, 400);
    assert.equal((await call(returned)).status, 200);
    assert.equal((await call(returned)).status, 400);
    Deno.env.set('ACTV_MP_OAUTH_REDIRECT_URL', 'https://other.example/api/mercadopago/callback');
    assert.equal((await call({ action: 'start', eventId: event })).status, 503);
    Deno.env.set('ACTV_MP_OAUTH_REDIRECT_URL', environment.ACTV_MP_OAUTH_REDIRECT_URL);
    assert.equal(exchanges, 1);
    const connected = await connectedMercadoPago(event, null);
    assert.equal(connected?.collectorId, '123456');
    assert.equal(connected?.accessToken, 'APP_USR-access-two');
    assert.equal(connected?.publicKey, 'APP_USR-public-key-123');
    assert.equal(refreshes, 1);
    explicitLiveMode = true;
    await assert.rejects(exchangeOAuthToken({ grant_type: 'refresh_token', refresh_token: 'refresh-fixture-one' }),
      /mercadopago_oauth_mode_mismatch/);
    explicitLiveMode = false;
    sellerTags = [];
    await assert.rejects(exchangeOAuthToken({ grant_type: 'refresh_token', refresh_token: 'refresh-fixture-one' }),
      /mercadopago_test_seller_required/);
    sellerTags = ['test_user'];
    sellerId = 654321;
    await assert.rejects(exchangeOAuthToken({ grant_type: 'refresh_token', refresh_token: 'refresh-fixture-one' }),
      /mercadopago_test_seller_required/);
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key); else Deno.env.set(key, value);
    }
  }
});

Deno.test('seller credentials are resolved and decrypted independently per event and order', async () => {
  const environment: Record<string, string> = { ACTV_STRIPE_MODE: 'test', ACTV_MP_OAUTH_CLIENT_ID: '12345678',
    ACTV_APP_URL: 'https://actv.example',
    ACTV_MP_OAUTH_CLIENT_SECRET: 'private-fixture', ACTV_MP_OAUTH_REDIRECT_URL: 'https://actv.example/api/mercadopago/callback',
    ACTV_MP_OAUTH_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ACTV_MP_TEST_WEBHOOK_SECRET: 'fixture-secret',
    ACTV_MP_TEST_WEBHOOK_URL: 'https://fixture.invalid/functions/v1/actv-mercadopago-webhook',
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service' };
  const saved = new Map(Object.keys(environment).map(name => [name, Deno.env.get(name)]));
  const oldFetch = globalThis.fetch;
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  try {
    for (const [key, value] of Object.entries(environment)) Deno.env.set(key, value);
    const key = new Uint8Array(32);
    const a = await encryptOAuthSecret('TEST-token-a', key, first, false);
    const b = await encryptOAuthSecret('TEST-token-b', key, second, false);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path === '/users/me') {
        const authorization = request.headers.get('authorization');
        assert(['Bearer TEST-token-a', 'Bearer TEST-token-b'].includes(authorization ?? ''));
        const id = authorization === 'Bearer TEST-token-a' ? 1111 : 2222;
        return Response.json({ id, country_id: 'MX', tags: ['test_user'] });
      }
      const args = await request.json();
      if (path === '/rest/v1/rpc/actv_reserve_mp_direct') {
        assert.equal(args.p_collector_id, args.p_event_id === first ? '1111' : '2222');
        return Response.json({ order_id: 'synthetic', mercadopago_collector_id: args.p_collector_id });
      }
      assert.equal(path, '/rest/v1/rpc/actv_mp_oauth_credentials');
      const isA = args.p_event_id === first || args.p_order_id === first;
      const isB = args.p_event_id === second || args.p_order_id === second;
      if (!isA && !isB) return Response.json(null);
      return Response.json({ organizer_id: isA ? first : second, collector_id: isA ? '1111' : '2222',
        live_mode: false, public_key: 'TEST-public-key', access_ciphertext: isA ? a : b,
        refresh_ciphertext: isA ? a : b, expires_at: new Date(Date.now() + 3600000).toISOString(), refresh_claim: null });
    };
    assert.equal((await connectedMercadoPago(first, null))?.accessToken, 'TEST-token-a');
    assert.equal((await connectedMercadoPago(null, second))?.accessToken, 'TEST-token-b');
    assert.equal(await connectedMercadoPago('33333333-3333-4333-8333-333333333333', null), null);
    assert.equal((await reserveMercadoPagoDirect(first, crypto.randomUUID(), [], 'a@example.invalid')).mercadopago_collector_id, '1111');
    assert.equal((await reserveMercadoPagoDirect(second, crypto.randomUUID(), [], 'b@example.invalid')).mercadopago_collector_id, '2222');
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key); else Deno.env.set(key, value);
    }
  }
});

Deno.test('only sandbox payment failures return sanitized provider diagnostics', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = () => Promise.resolve(Response.json({
      error: 'bad_request', message: 'Invalid payer alice@example.invalid',
      cause: [{ code: 2034, description: 'Private payment token value123' }, { code: 'untrusted provider text' }],
    }, { status: 400 }));
    const { requestMercadoPago, submitMercadoPagoSandboxPayment } = await import('../_shared/payments/mercado-pago/mercado-pago.ts');
    const { HttpError } = await import('../_shared/http.ts');
    for (const credential of ['TEST-sandbox', 'APP_USR-sandbox']) await assert.rejects(
      submitMercadoPagoSandboxPayment(credential, {}, 'fixture-attempt'), (error: unknown) => {
      assert(error instanceof HttpError);
      assert.equal(error.code, 'mercadopago_provider_unavailable');
      assert.deepEqual(error.diagnostic, {
        providerStatus: 400, providerError: 'bad_request', providerCauseCodes: ['2034'],
        providerFields: ['invalid', 'payer', 'token'],
      });
      return true;
    });
    for (const credential of ['TEST-sandbox', 'APP_USR-live']) await assert.rejects(
      requestMercadoPago(credential, '/v1/payments', {}), (error: unknown) => {
      assert(error instanceof HttpError);
      assert.equal(error.diagnostic, undefined);
      return true;
    });
    for (const [message, fields] of [['error_pricing', ['error_pricing']], ['private fixture text', []]] as const) {
      globalThis.fetch = () => Promise.resolve(Response.json({
        error: 'bad_request', message, cause: [{ code: 10107, description: 'private fixture text' }],
      }, { status: 400 }));
      await assert.rejects(submitMercadoPagoSandboxPayment('APP_USR-sandbox', {}, 'fixture-attempt'), (error: unknown) => {
        assert(error instanceof HttpError);
        assert.equal(error.status, 503);
        assert.equal(error.code, 'mercadopago_sandbox_10107');
        assert.deepEqual(error.diagnostic?.providerFields, fields);
        return true;
      });
    }
    globalThis.fetch = () => Promise.resolve(Response.json({ error: 'bad_request', cause: [{ code: 2062 }] }, { status: 400 }));
    await assert.rejects(submitMercadoPagoSandboxPayment('APP_USR-sandbox', {}, 'fixture-attempt'),
      /mercadopago_card_input_rejected/);
  } finally {
    globalThis.fetch = original;
  }
});
