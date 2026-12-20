import assert from 'node:assert/strict';
import { webhookHandler } from '../../../actv-mercadopago-webhook/index.ts';
import { getMercadoPagoChargeback, mercadoPagoChargebackTopic } from './mercado-pago.ts';

const caseId = '233000061680860001';
const collector = '634060442';
const paymentId = '81968653106';
const origin = 'https://staging.fixture.invalid';
const secret = 'fixture-chargeback-signing-secret';

Deno.test('a signed chargeback is queued by its full case ID with seller and payment hints', async () => {
  const env = {
    ACTV_STRIPE_MODE: 'test', SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    ACTV_MP_TEST_WEBHOOK_SECRET: secret, ACTV_MP_TEST_WEBHOOK_URL: origin + '/functions/v1/actv-mercadopago-webhook',
  };
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const nativeFetch = globalThis.fetch;
  const received: unknown[] = [];
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      assert.equal(req.url, origin + '/rest/v1/rpc/actv_queue_mp_chargeback');
      received.push(await req.json());
      return new Response(null, { status: 204 });
    };

    const ts = String(Date.now());
    const requestId = 'fixture-chargeback-request';
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key,
      encoder.encode('id:' + caseId + ';request-id:' + requestId + ';ts:' + ts + ';')));
    const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    const run = (type: string | null, id = caseId, live_mode = false, simulated = false) => {
      const query = new URLSearchParams({ 'data.id': id });
      if (type) query.set('type', type);
      return webhookHandler(new Request(origin + '/functions/v1/actv-mercadopago-webhook?' + query, {
        method: 'POST', headers: { 'x-request-id': requestId, 'x-signature': 'ts=' + ts + ',v1=' + hex },
        body: JSON.stringify({ type: simulated ? 'test' : mercadoPagoChargebackTopic, action: simulated ? 'test.created' : undefined, live_mode, user_id: Number(collector),
          data: { id: simulated ? caseId : Number(caseId), payment_id: Number(paymentId) } }),
      }));
    };
    assert.equal((await run(mercadoPagoChargebackTopic, '233000061680860002')).status, 401);
    assert.equal((await run(mercadoPagoChargebackTopic, caseId, true)).status, 400);
    assert.equal((await run(mercadoPagoChargebackTopic)).status, 200);
    assert.equal((await run(null)).status, 200);
    assert.equal((await run(mercadoPagoChargebackTopic, caseId, false, true)).status, 200);
    assert.equal((await run(mercadoPagoChargebackTopic, caseId, true, true)).status, 400);
    assert.equal((await run(mercadoPagoChargebackTopic, '233000061680860002', false, true)).status, 401);
    assert.deepEqual(received, Array.from({ length: 2 }, () => ({
      p_case: caseId, p_payment: paymentId, p_collector: collector,
    })));
  } finally {
    globalThis.fetch = nativeFetch;
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});

Deno.test('chargeback reads are seller-scoped and use only a matching sandbox case', async () => {
  const nativeFetch = globalThis.fetch;
  const payload = { id: caseId, live_mode: false, currency: 'MXN', coverage_applied: null, payments: [Number(paymentId)] };
  try {
    globalThis.fetch = (input, init) => {
      const req = new Request(input, init);
      assert.equal(req.url, 'https://api.mercadopago.com/v1/chargebacks/' + caseId);
      assert.equal(req.headers.get('x-caller-id'), collector);
      assert.equal(req.headers.get('authorization'), 'Bearer TEST-seller');
      return Promise.resolve(Response.json(payload));
    };
    assert.deepEqual(await getMercadoPagoChargeback('TEST-seller', collector, caseId), { payments: [paymentId], coverage: null });
    payload.live_mode = true;
    await assert.rejects(getMercadoPagoChargeback('TEST-seller', collector, caseId), /mercadopago_chargeback_mismatch/);
    payload.live_mode = false;
    payload.id = '234';
    await assert.rejects(getMercadoPagoChargeback('TEST-seller', collector, caseId), /mercadopago_chargeback_mismatch/);
  } finally {
    globalThis.fetch = nativeFetch;
  }
});

Deno.test('an application payment notification queues only the signed payment identity', async () => {
  const env = {
    ACTV_STRIPE_MODE: 'test', SUPABASE_URL: origin, SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    ACTV_MP_TEST_WEBHOOK_SECRET: secret, ACTV_MP_TEST_WEBHOOK_URL: origin + '/functions/v1/actv-mercadopago-webhook',
  };
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const nativeFetch = globalThis.fetch;
  let queued = true;
  const received: unknown[] = [];
  try {
    for (const [name, value] of Object.entries(env)) Deno.env.set(name, value);
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      assert.equal(req.url, origin + '/rest/v1/rpc/actv_queue_bound_mp_direct_notice');
      received.push(await req.json());
      return Response.json(queued);
    };
    const ts = String(Date.now());
    const requestId = 'fixture-payment-request';
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const hash = new Uint8Array(await crypto.subtle.sign('HMAC', key,
      encoder.encode('id:' + paymentId + ';request-id:' + requestId + ';ts:' + ts + ';')));
    const hex = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    const run = (id = paymentId) => webhookHandler(new Request(origin + '/functions/v1/actv-mercadopago-webhook?' +
      new URLSearchParams({ 'data.id': id, type: 'payment' }), {
      method: 'POST', headers: { 'x-request-id': requestId, 'x-signature': 'ts=' + ts + ',v1=' + hex },
      // The signed query payment ID is authoritative. Body fields cannot select an order or seller.
      body: JSON.stringify({ type: 'payment', data: { id: '9999' }, user_id: '1234' }),
    }));
    assert.equal((await run('111111')).status, 401);
    assert.deepEqual(await (await run()).json(), { received: true, queued: true });
    queued = false;
    assert.deepEqual(await (await run()).json(), { received: true, queued: false });
    Deno.env.set('ACTV_STRIPE_MODE', 'live');
    assert.equal((await run()).status, 503);
    assert.deepEqual(received, Array.from({ length: 2 }, () => ({ p_payment_id: paymentId, p_live_mode: false })));
  } finally {
    globalThis.fetch = nativeFetch;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
