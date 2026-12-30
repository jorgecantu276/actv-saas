import assert from 'node:assert/strict';
import { paymentDecision } from './mercado-pago-decision.ts';
import { marketplaceFeeEvidence } from './mercado-pago.ts';

Deno.test('seller fee evidence distinguishes absent, zero, original amounts and competing observations', () => {
  assert.deepEqual(marketplaceFeeEvidence({fee_details:[{type:'mercadopago_fee',amount:1}]}),{fee:null,evidence:'missing'});
  assert.deepEqual(marketplaceFeeEvidence({marketplace_fee:0}),{fee:0,evidence:'explicit'});
  const detail = {type:'application_fee',amount:15};
  const charge = {type:'fee',name:'marketplace_fee',amounts:{original:'15.00',refunded:'5.00'}};
  assert.deepEqual(marketplaceFeeEvidence({charges_details:[charge]}),{fee:1500,evidence:'explicit'});
  assert.deepEqual(marketplaceFeeEvidence({application_fee:15,fee_details:[detail],charges_details:[charge]}),{fee:1500,evidence:'explicit'});
  for (const data of [{application_fee:0,fee_details:[detail]},{fee_details:[detail,detail]},
    {application_fee:'bad'}, {charges_details:[charge,charge]}, {marketplace_fee:0,charges_details:[charge]}]) {
    assert.deepEqual(marketplaceFeeEvidence(data),{fee:null,evidence:'conflict'});
  }
});
import { checkoutHandler } from '../../../actv-checkout/index.ts';
import { getMercadoPagoDirectState, mercadoPagoDirectConfig, mercadoPagoWebhookConfig, reconcileMercadoPagoDirect } from './mercado-pago-direct.ts';

const orderId = '11111111-1111-4111-8111-111111111111';
const token = '22222222-2222-4222-8222-222222222222';
const attemptId = '33333333-3333-4333-8333-333333333333';
const order = {
  order_id: orderId, status_token: token, channel: 'online', state: 'pending', provider: 'mercadopago',
  mercadopago_direct: true, buyer_email: 'runner@example.invalid', live_mode: false, currency: 'mxn',
  mercadopago_collector_id: '42222222', amount: 35000, application_fee_amount: 1500,
  items: [{ name: 'Individual', amount: 35000 }],
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};

for (const fee of [0, 1500]) Deno.test(`integrated Mercado Pago reconciles a lost POST once with a fee of ${fee}`, async () => {
  const paymentOrder = { ...order, application_fee_amount: fee };
  const env = {
    ACTV_STRIPE_MODE: 'test', ACTV_APP_URL: 'http://localhost:3000',
    ACTV_MP_DIRECT_TEST_PUBLIC_KEY: 'TEST-public-key', ACTV_MP_TEST_SELLER_TOKEN: 'TEST-seller-key',
    ACTV_MP_TEST_COLLECTOR_ID: order.mercadopago_collector_id, ACTV_MP_TEST_WEBHOOK_SECRET: 'fixture-secret',
    ACTV_MP_TEST_WEBHOOK_URL: 'https://fixture.invalid/functions/v1/actv-mercadopago-webhook',
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
  };
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const oldFetch = globalThis.fetch;
  let posts = 0;
  let notices = 0;
  let throttleLookup = false;
  let searchBody: unknown = { paging: { total: 1, offset: 0, limit: 2 }, results: [{ id: 52222222 }] };
  const lookupFailures: Array<string | null> = [];
  const submissions: unknown[] = [];
  let attemptState = 'processing';
  let dispatchUnavailable = fee === 0;
  let challenge = true;
  let override: Record<string, unknown> = {};
  const attempt = { id: attemptId, payment_id: null, notice_payment_id: null, notice_version: 0,
    created_at: new Date(Date.now() - (fee === 0 ? 0 : 60 * 86_400_000)).toISOString(),
    checked_at: new Date().toISOString(), order: paymentOrder };
  const bank = { external_resource_url: 'https://bank.example.invalid/3ds', creq: 'Y2hhbGxlbmdl' };
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname === 'api.mercadopago.com') {
        assert.equal(request.headers.get('authorization'), 'Bearer TEST-seller-key');
        if (request.method === 'POST') {
          posts++;
          assert.equal(url.pathname, '/v1/payments');
          assert.equal(request.headers.get('x-idempotency-key'), attemptId);
          const payload = await request.json();
          assert.equal(payload.transaction_amount, 350);
          assert.equal(Object.hasOwn(payload, 'application_fee'), fee > 0);
          if (fee > 0) assert.equal(payload.application_fee, fee / 100);
          assert.equal(payload.installments, 1);
          assert.equal(payload.external_reference, attemptId);
          assert.equal(payload.three_d_secure_mode, 'optional');
          assert.equal(new URL(payload.notification_url).searchParams.get('attempt_id'), attemptId);
          throw new TypeError('The request reached the provider, but its response was lost.');
        }
        if (url.pathname === '/v1/payments/search') {
          assert.equal(url.searchParams.get('external_reference'), attemptId);
          assert.equal(url.searchParams.get('begin_date'), new Date(Date.parse(attempt.created_at) - 86_400_000).toISOString());
          if (throttleLookup) return new Response(null, { status: 429, headers: { 'Retry-After': '120', 'x-request-id': 'mp_fixture_1' } });
          return Response.json(searchBody);
        }
        assert.equal(url.pathname, '/v1/payments/52222222');
        return Response.json({ id: 52222222, currency_id: 'MXN', collector_id: 42222222, live_mode: false,
          external_reference: attemptId, payment_type_id: 'credit_card', transaction_amount: 350,
          installments: 1, captured: !challenge, fee_details: fee > 0 ? [{ type: 'application_fee', amount: fee / 100 }] : [],
          status: challenge ? 'pending' : 'approved', status_detail: challenge ? 'pending_challenge' : 'accredited',
          three_ds_info: challenge ? bank : undefined, ...override });
      }
      switch (url.pathname.split('/').at(-1)) {
        case 'actv_mp_direct_status':
          assert.equal((await request.json()).p_status_token, token);
          return Response.json(paymentOrder);
        case 'actv_prepare_mp_direct': return Response.json({ ...attempt, send: posts === 0 });
        case 'actv_claim_mp_dispatch': {
          assert.deepEqual(await request.json(), { p_order_id: orderId, p_attempt_id: attemptId, p_live_mode: false });
          return Response.json(!dispatchUnavailable && posts === 0);
        }
        case 'actv_claim_mp_direct': return Response.json(dispatchUnavailable ? null : attempt);
        case 'actv_mp_attempt_state': return Response.json({ state: attemptState, dispatch_available: dispatchUnavailable });
        case 'actv_note_mp_submission_outcome': {
          submissions.push(await request.json());
          return Response.json(true);
        }
        case 'actv_defer_mp_direct_lookup':
        case 'actv_note_mp_direct_lookup': {
          const args = await request.json();
          assert.equal(args.p_attempt_id, attempt.id);
          assert.equal(args.p_checked_at, attempt.checked_at);
          assert.equal(args.p_notice_version, attempt.notice_version);
          if (args.p_failure === 'mercadopago_rate_limited') assert.equal(args.p_wait, 120);
          lookupFailures.push(args.p_failure);
          return Response.json(null);
        }
        case 'actv_apply_mp_direct': {
          const args = await request.json();
          assert.equal(args.p_state, challenge ? 'action_required' : 'captured');
          assert.equal(args.p_fee, fee || null);
          attemptState = args.p_state;
          notices++;
          return Response.json(challenge ? paymentOrder : { ...paymentOrder, state: 'issued', mercadopago_payment_id: '52222222',
            registrations: [{ folio_asignado: '001' }] });
        }
        default: throw new Error(`Unexpected fixture request ${url.pathname}`);
      }
    };
    const call = (action: string) => checkoutHandler(new Request('http://localhost:3000/functions', {
      method: 'POST', body: JSON.stringify({ action, orderId, orderToken: token,
        cardToken: 'fake-token', method: 'visa', amount: 1 }),
    }));
    if (dispatchUnavailable) {
      const unsubmitted = await (await call('submit_mp')).json();
      assert.equal(unsubmitted.mercadoPago.retryAllowed, true);
      assert.equal(posts, 0);
      assert.deepEqual(submissions, []);
      dispatchUnavailable = false;
    }
    assert.equal((await call('submit_mp')).status, 503);
    assert.deepEqual(submissions,[{ p_attempt_id:attemptId,p_live_mode:false,p_outcome:'transport_error',
      p_http_status:null,p_provider_error:'transport_error',p_cause_codes:[] }]);
    throttleLookup = true;
    const throttled = await (await call('open_mp')).json();
    assert.equal(throttled.status, 'pending');
    assert.deepEqual(throttled.folios, []);
    assert.equal(throttled.mercadoPago.retryAllowed, false);
    assert.equal(throttled.mercadoPago.challenge, undefined);
    assert.equal(lookupFailures.at(-1), 'mercadopago_rate_limited');
    throttleLookup = false;
    if (fee === 0) {
      for (const [payload, error] of [
        [{ results: [] }, 'mercadopago_search_invalid'],
        [{ paging: { total: 1, offset: 0 }, results: [{ id: null }] }, 'mercadopago_search_invalid'],
        [{ paging: { total: 1, offset: 0 }, results: [] }, 'mercadopago_search_invalid'],
        [{ paging: { total: 2, offset: 0 }, results: [{ id: 52222222 }] }, 'mercadopago_multiple_payments'],
        [{ paging: { total: 0, offset: 0 }, results: [] }, 'mercadopago_payment_not_found'],
      ] as const) {
        searchBody = payload;
        const uncertain = await (await call('open_mp')).json();
        assert.equal(uncertain.status, 'pending');
        assert.deepEqual(uncertain.folios, []);
        assert.equal(uncertain.mercadoPago.retryAllowed, false);
        assert.equal(uncertain.mercadoPago.challenge, undefined);
        assert.equal(lookupFailures.at(-1), error);
        assert.equal(posts, 1);
        assert.equal(notices, 0);
      }
      searchBody = { paging: { total: 1, offset: 0, limit: 2 }, results: [{ id: 52222222 }] };
    }
    for (const status of ['rejected','cancelled','pending']) {
      for (const fixture of [{captured:true}, {captured:null}, {captured:false, transaction_amount_refunded:1}]) {
        override = {status,...fixture};
        const held = await (await call('open_mp')).json();
        assert.equal(held.mercadoPago.retryAllowed,false);
        assert.equal(held.mercadoPago.challenge,undefined);
        assert.deepEqual(held.folios,[]);
        assert.equal(notices,0);
        assert.equal(lookupFailures.at(-1),'mercadopago_capture_mismatch');
      }
    }
    override = { status:'approved', captured:true, application_fee:1, marketplace_fee:2 };
    await call('open_mp');
    assert.equal(notices,0);
    assert.equal(lookupFailures.at(-1),'mercadopago_fee_mismatch');
    override = {};
    const pending = await (await call('submit_mp')).json();
    assert.deepEqual(pending.folios, []);
    assert.deepEqual(pending.mercadoPago.challenge, { url: bank.external_resource_url, creq: bank.creq });
    assert.equal(pending.mercadoPago.retryAllowed, false);
    if (fee === 0) {
      paymentOrder.expires_at = new Date(Date.now() - 1000).toISOString();
      const expired = await (await call('open_mp')).json();
      assert.equal(expired.paymentNeedsReview, true);
      assert.equal(expired.mercadoPago.challenge, undefined);
      assert.equal(expired.mercadoPago.retryAllowed, false);
      assert.deepEqual(expired.folios, []);
      paymentOrder.expires_at = order.expires_at;
    }
    challenge = false;
    const issued = await (await call('open_mp')).json();
    assert.deepEqual(issued.folios, ['001']);
    assert.equal(lookupFailures.at(-1), null);
    assert.equal(posts, 1);
    assert.equal(notices, fee === 0 ? 3 : 2);
    Deno.env.set('ACTV_STRIPE_MODE', 'live');
    assert.equal(mercadoPagoDirectConfig(), undefined);
    Deno.env.set('ACTV_STRIPE_MODE', 'test');
    Deno.env.set('SUPABASE_URL', 'https://sandbox-example.supabase.co');
    assert.equal(mercadoPagoWebhookConfig(), undefined);
    Deno.env.set('ACTV_MP_TEST_WEBHOOK_URL', 'https://sandbox-example.supabase.co/functions/v1/actv-mercadopago-webhook');
    assert.ok(mercadoPagoWebhookConfig());
    assert.equal(mercadoPagoDirectConfig(), undefined);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});

Deno.test('a valid notice for a different attempt cannot bind a payment to this order', async () => {
  const env: Record<string, string> = { ACTV_STRIPE_MODE: 'test', ACTV_MP_DIRECT_TEST_PUBLIC_KEY: 'TEST-public-key',
    ACTV_MP_TEST_SELLER_TOKEN: 'TEST-seller-key', ACTV_MP_TEST_COLLECTOR_ID: order.mercadopago_collector_id,
    ACTV_MP_TEST_WEBHOOK_SECRET: 'fixture-secret',
    ACTV_MP_TEST_WEBHOOK_URL: 'https://fixture.invalid/functions/v1/actv-mercadopago-webhook',
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key' };
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const oldFetch = globalThis.fetch;
  let discarded = 0;
  const foreignReference = crypto.randomUUID();
  let providerEvidence: Record<string, unknown> = { id: 52222222, collector_id: Number(order.mercadopago_collector_id),
    external_reference: foreignReference, live_mode: false };
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.hostname === 'api.mercadopago.com') return Response.json(providerEvidence);
      switch (url.pathname.split('/').at(-1)) {
        case 'actv_claim_mp_direct': return Response.json({ id: attemptId, payment_id: null,
          notice_payment_id: '52222222', notice_version: 7, order });
        case 'actv_mp_confirm_foreign_notice': {
          const args = await request.json();
          assert.equal(args.p_notice_version, 7); assert.equal(args.p_attempt_id, attemptId); discarded++;
          return Response.json(true);
        }
        case 'actv_mp_attempt_state': return Response.json({ state: 'processing' });
        default: throw new Error(`Unexpected fixture ${url.pathname}`);
      }
    };
    const result = await getMercadoPagoDirectState({ ...order, provider: 'mercadopago', channel: 'online',
      state: 'pending', mercadopago_direct: true, account_id: null, reader_id: null,
      provider_session_id: null, provider_payment_id: null });
    assert.equal(discarded, 1);
    assert.equal(result.order.state, 'pending');
    assert.equal(result.retryAllowed, false);
    for (const incorrect of [
      { id: 52222223 }, { live_mode: true }, { live_mode: undefined }, { collector_id: null },
      { external_reference: null }, { external_reference: '' },
      { external_reference: attemptId, collector_id: 99999999 },
    ]) {
      providerEvidence = { id: 52222222,collector_id: Number(order.mercadopago_collector_id),external_reference: foreignReference,live_mode: false,...incorrect };
      const held = await getMercadoPagoDirectState({ ...order, provider: 'mercadopago', channel: 'online', state: 'pending',
        mercadopago_direct: true, account_id: null, reader_id: null, provider_session_id: null, provider_payment_id: null });
      assert.equal(held.retryAllowed, false);
      assert.equal(discarded, 1, 'Missing or conflicting binding evidence must never be discarded as proven foreign');
    }
  } finally {
    globalThis.fetch = oldFetch;
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key); else Deno.env.set(key, value);
    }
  }
});

Deno.test('reconciliation fails closed when the webhook configuration is absent', async () => {
  const names = ['ACTV_STRIPE_MODE', 'ACTV_MP_TEST_WEBHOOK_SECRET', 'ACTV_MP_TEST_WEBHOOK_URL', 'SUPABASE_URL'];
  const saved = names.map(name => [name, Deno.env.get(name)] as const);
  const fetcher = globalThis.fetch;
  try {
    Deno.env.set('ACTV_STRIPE_MODE', 'test');
    Deno.env.set('SUPABASE_URL', 'https://fixture.invalid');
    Deno.env.delete('ACTV_MP_TEST_WEBHOOK_SECRET');
    Deno.env.delete('ACTV_MP_TEST_WEBHOOK_URL');
    globalThis.fetch = () => { throw new Error('Unexpected network request'); };
    await assert.rejects(reconcileMercadoPagoDirect(), /mercadopago_webhook_configuration/);
  } finally {
    globalThis.fetch = fetcher;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

Deno.test('checkout and recovery require matching capture evidence for the same provider result', () => {
  for (const [status, statusDetail, state] of [
    ['pending', 'pending_challenge', 'action_required'],
    ['rejected', null, 'rejected'],
    ['cancelled', null, 'rejected'],
  ]) {
    const observation = { status, statusDetail, captured: false, refunded: 0 };
    assert.deepEqual(paymentDecision(observation), { state, conflict: false });
    for (const captured of [true, null, undefined, 'false']) {
      assert(paymentDecision({ ...observation, captured }).conflict);
    }
    assert(paymentDecision({ ...observation, refunded: 1 }).conflict);
  }
  for (const [status, refunded, state] of [
    ['approved', 0, 'captured'],
    ['approved', 10, 'reversed'],
    ['refunded', 100, 'reversed'],
    ['charged_back', 0, 'disputed'],
  ] as const) {
    const observation = { status, statusDetail: 'accredited', captured: true, refunded };
    assert.deepEqual(paymentDecision(observation), { state, conflict: false });
    assert(paymentDecision({ ...observation, captured: false }).conflict);
    assert(paymentDecision({ ...observation, captured: null }).conflict);
  }
  assert.equal(paymentDecision({status:'pending', statusDetail:null, captured:false, refunded:0}).state, 'processing');
});
