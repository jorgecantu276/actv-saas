import { strict as assert } from 'node:assert';
import { encryptOAuthSecret, oauthKey, oauthRandom } from '../_shared/mercado-pago-oauth-crypto.ts';
import { adminPaymentsHandler } from './index.ts';

Deno.test('Mercado Pago recovers a late full refund after losing the response', async () => {
  const orderId = '00000000-0000-4000-8000-000000000010';
  const actor = '00000000-0000-4000-8000-000000000011';
  const requestId = '00000000-0000-4000-8000-000000000012';
  const attempt = '00000000-0000-4000-8000-000000000013';
  const account = '12345678';
  const paymentId = '87654321';
  const refundId = '11223344';
  const key = oauthRandom();
  const env = {
    ACTV_APP_URL: 'https://fixture.invalid', ACTV_STRIPE_MODE: 'test',
    ACTV_MP_OAUTH_CLIENT_ID: '12345678', ACTV_MP_OAUTH_CLIENT_SECRET: 'fixture',
    ACTV_MP_OAUTH_REDIRECT_URL: 'https://fixture.invalid/api/mercadopago/callback',
    ACTV_MP_OAUTH_ENCRYPTION_KEY: key,
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
  };
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const oldFetch = globalThis.fetch;
  const credential = { organizer_id: actor, collector_id: account, expires_at: new Date(Date.now() + 600_000).toISOString(),
    access_ciphertext: await encryptOAuthSecret('TEST-seller-key', oauthKey(key), actor, false) };
  const order = {
    id: orderId, state: 'review', late_capture: true, provider: 'mercadopago', channel: 'online',
    mp_attempt: attempt, mp_collector: account, currency: 'mxn', amount: 10000, payment_id: paymentId,
  };
  const refund = { id: refundId, payment_id: paymentId, status: 'approved', amount: 100 };
  let request: { id: string; requested_at: string; provider_refund_id: string | null } | null = null;
  let posts = 0;
  let accepted = false;
  let wrongAccount = true;
  try {
    for (const [name, value] of Object.entries(env)) Deno.env.set(name, value);
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      if (url.pathname === '/auth/v1/user') return Response.json({ id: actor });
      switch (url.pathname.split('/').at(-1)) {
        case 'actv_mp_oauth_credentials': return Response.json(credential);
        case 'actv_admin_payment': return Response.json({ ...order, refund_request: request });
        case 'actv_admin_begin_refund':
          assert.equal((await req.json()).p_reason, 'late_payment');
          request ??= { id: requestId, requested_at: new Date().toISOString(), provider_refund_id: null };
          return Response.json({ ...order, refund_request: request });
        case 'actv_admin_record_mp_refund':
          assert.equal((await req.json()).p_refund, refundId);
          assert.ok(request);
          request.provider_refund_id = refundId;
          return Response.json('succeeded');
      }
      assert.equal(url.origin, 'https://api.mercadopago.com');
      assert.equal(req.headers.get('authorization'), 'Bearer TEST-seller-key');
      if (url.pathname === '/v1/payments/' + paymentId) {
        return Response.json({ id: paymentId, collector_id: wrongAccount ? '77777777' : account,
          external_reference: attempt, live_mode: false, currency_id: 'MXN', transaction_amount: 100,
          captured: true, payment_type_id: 'credit_card', status: accepted ? 'refunded' : 'approved',
          status_detail: accepted ? 'refunded' : 'accredited', transaction_amount_refunded: accepted ? 100 : 0,
          refunds: accepted ? [refund] : undefined });
      }
      if (req.method === 'GET') {
        assert.equal(url.pathname, '/v1/payments/' + paymentId + '/refunds/');
        return Response.json([]);
      }
      assert.equal(url.pathname, '/v1/payments/' + paymentId + '/refunds');
      assert.equal(req.headers.get('x-idempotency-key'), requestId);
      assert.deepEqual(await req.json(), {});
      posts++;
      accepted = true;
      throw new TypeError('Refund created, response lost');
    };
    const run = () => adminPaymentsHandler(new Request('https://fixture.invalid', {
      method: 'POST', headers: { authorization: 'Bearer synthetic-session' },
      body: JSON.stringify({ action: 'refund', orderId, reason: 'late_payment', refundCommission: false, confirmed: true }),
    }));
    assert.equal((await run()).status, 409);
    assert.equal(posts, 0);
    wrongAccount = false;
    assert.equal((await run()).status, 503);
    for (let replay = 0; replay < 2; replay++) {
      const response = await run();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { id: refundId, status: 'succeeded', amount: 10000 });
    }
    assert.equal(posts, 1);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
