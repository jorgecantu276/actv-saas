import { strict as assert } from 'node:assert';
import { encryptOAuthSecret, oauthKey, oauthRandom } from '../_shared/payments/mercado-pago/mercado-pago-oauth-crypto.ts';
import { adminPaymentsHandler } from './index.ts';
import { HttpError } from '../_shared/http.ts';
import { submitMercadoPagoRefund } from '../_shared/payments/mercado-pago/mercado-pago.ts';
import { executeMercadoPagoRefund, inspectMercadoPagoRefund, reconcileMercadoPagoKnownRefund, type MercadoPagoRefund } from '../_shared/payments/mercado-pago/mercado-pago-refunds.ts';

Deno.test('a partial refund uses the sandbox payment history and reads the same refund on replay', async () => {
  const order = crypto.randomUUID(), actor = crypto.randomUUID(), attempt = crypto.randomUUID();
  const key = oauthRandom();
  const env = {
    ACTV_APP_URL: 'https://fixture.invalid', ACTV_STRIPE_MODE: 'test',
    ACTV_MP_OAUTH_CLIENT_ID: '12345678', ACTV_MP_OAUTH_CLIENT_SECRET: 'fixture',
    ACTV_MP_OAUTH_REDIRECT_URL: 'https://fixture.invalid/api/mercadopago/callback',
    ACTV_MP_OAUTH_ENCRYPTION_KEY: key,
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
  };
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const nativeFetch = globalThis.fetch;
  const credential = { organizer_id: actor, live_mode: false, collector_id: '12345678', expires_at: new Date(Date.now() + 1_000_000).toISOString(),
    access_ciphertext: await encryptOAuthSecret('TEST-seller-key', oauthKey(key), actor, false) };
  const row: MercadoPagoRefund = {
    id: crypto.randomUUID(), order_id: order, attempt_id: attempt, payment_id: '11188811',
    collector: '12345678', amount: 10000, captured: 20000, duplicate: false,
    requested_at: new Date().toISOString(), status: 'requested', provider_refund_id: null,
  };
  const refund = { id: 99188811, payment_id: 11188811, amount: 100, status: 'approved', date_created: new Date().toISOString() };
  const next = { ...row, id: crypto.randomUUID(), known_refunds: { [String(refund.id)]: 10000 } };
  const nextRefund = { ...refund, id: 99188812 };
  let active = row;
  let fullRecovery: boolean | undefined;
  let standalone: unknown = [];
  let listReads = 0;
  let historyOverride: unknown[] | undefined;
  let detailOverride = {};
  let reviewed = 0;
  let posts = 0;
  let dispatchAllowed = true;
  let refundedOverride: number | undefined;
  try {
    for (const [name, value] of Object.entries(env)) Deno.env.set(name, value);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path === '/v1/payments/' + row.payment_id + '/refunds/') {
        assert.equal(request.method, 'GET');
        assert.equal(request.headers.has('x-idempotency-key'), false);
        listReads++;
        return standalone === null ? Response.json({}, {status:403}) : Response.json(standalone);
      }
      if (path.endsWith('/actv_mp_oauth_credentials')) return Response.json(credential);
      if (path.endsWith('/actv_claim_mp_known_refund')) {
        return Response.json({...row, status:'pending', provider_refund_id:String(refund.id),
          ...(fullRecovery === undefined ? {} : { amount:20000, duplicate:fullRecovery })});
      }
      if (path.endsWith('/actv_claim_mp_refund_dispatch')) {
        assert.deepEqual(await request.json(),{p_request:active.id,p_attempt:active.attempt_id});
        return Response.json(dispatchAllowed);
      }
      if (path.endsWith('/actv_bind_mp_reviewed_refund')) {
        const args = await request.json();
        assert.equal(args.p_operator, actor);
        assert.equal(args.p_case,'CASE-2001');
        assert.deepEqual(args.p_items,[order]);
        assert.equal(args.p_request,row.id);
        reviewed++;
        return Response.json({ refund:args.p_refund, status:args.p_status });
      }
      if (path === '/v1/payments/' + row.payment_id + '/refunds/' + refund.id) {
        assert.equal(request.method,'GET');
        return Response.json({...refund,...detailOverride});
      }
      if (path.endsWith('/actv_record_mp_scoped_refund') || path.endsWith('/actv_record_mp_dispatch_result')) {
        const args = await request.json();
        assert.equal(args.p_refund, String(active.id === row.id ? refund.id : nextRefund.id));
        return Response.json({ refund: args.p_refund, status: args.p_status });
      }
      if (path === '/v1/payments/' + row.payment_id) return Response.json({
        id: row.payment_id, collector_id: row.collector, external_reference: attempt, currency_id: 'MXN',
        transaction_amount: 200, transaction_amount_refunded: refundedOverride ?? posts * 100, captured: true,
        live_mode: false, payment_type_id: 'credit_card', status: posts === 2 || fullRecovery !== undefined ? 'refunded' : 'approved',
        status_detail: posts === 2 || fullRecovery !== undefined ? 'refunded' : posts === 1 ? 'partially_refunded' : 'accredited',
        refunds: historyOverride ?? [refund, nextRefund].slice(0, posts),
      });
      assert.equal(path, '/v1/payments/' + row.payment_id + '/refunds');
      assert.equal(request.method, 'POST');
      assert.equal(request.headers.get('x-idempotency-key'), active.id);
      assert.deepEqual(await request.json(), { amount: 100 });
      posts++;
      return Response.json(active.id === row.id ? refund : nextRefund);
    };
    assert.deepEqual((await inspectMercadoPagoRefund({...row,mp_dispatch_claimed_at:null})).matches,[]);
    assert.equal((await inspectMercadoPagoRefund({...row,mp_dispatch_claimed_at:null})).definitelyUnsubmitted,true);
    assert.equal((await inspectMercadoPagoRefund({...row,mp_dispatch_claimed_at:row.requested_at})).definitelyUnsubmitted,false);
    const held = {...row,mp_dispatch_claimed_at:row.requested_at};
    assert.equal(listReads,1,'Only the dispatched, unbound case needs a second source');
    const empty = await inspectMercadoPagoRefund(held);
    assert.equal(empty.separateHistory,'empty');
    assert.equal(empty.refundedMinor,0);
    assert.equal(empty.definitelyUnsubmitted,false);
    standalone = [refund];
    const disputed = await inspectMercadoPagoRefund(held);
    assert.equal(disputed.separateHistory,'review');
    assert.equal(disputed.canReview,false);
    assert.deepEqual(disputed.matches,[]);
    standalone = [{...refund,payment_id:'9876543'}];
    assert.equal((await inspectMercadoPagoRefund(held)).separateHistory,'inconsistent');
    standalone = null;
    const unavailable = await inspectMercadoPagoRefund(held);
    assert.equal(unavailable.separateHistory,'unavailable');
    assert.equal(unavailable.definitelyUnsubmitted,false);
    assert.equal(posts,0);
    assert.equal(reviewed,0);
    dispatchAllowed = false;
    await assert.rejects(executeMercadoPagoRefund(row), /refund_needs_reconciliation/);
    assert.equal(posts,0);
    dispatchAllowed = true;
    const first = await executeMercadoPagoRefund(row);
    assert.equal((await inspectMercadoPagoRefund({...row,mp_dispatch_claimed_at:row.requested_at})).matches[0].id,String(refund.id));
    assert.equal(posts,1);
    await assert.rejects(executeMercadoPagoRefund(row), /refund_needs_reconciliation/);
    assert.deepEqual(await executeMercadoPagoRefund({ ...row, status: 'succeeded', provider_refund_id: String(refund.id) }), first);
    const lost = {...row,mp_dispatch_claimed_at:row.requested_at,item_ids:[order]};
    const review = {operator:actor,originalRequest:row.id,supportCase:'CASE-2001'};
    const bind = () => executeMercadoPagoRefund(lost,String(refund.id),review);
    await assert.rejects(executeMercadoPagoRefund(row,String(refund.id)), /refund_needs_reconciliation/);
    await assert.rejects(executeMercadoPagoRefund(lost,String(refund.id),{...review,originalRequest:next.id}), /refund_needs_reconciliation/);
    await assert.rejects(executeMercadoPagoRefund(lost,String(refund.id),{...review,supportCase:''}), /refund_needs_reconciliation/);
    assert.equal((await inspectMercadoPagoRefund(lost)).canReview,true);
    assert.equal(listReads,5,'A matching payment does not need an independent lookup');
    const delayed = {...lost,requested_at:new Date(Date.now()-12*60000).toISOString(),mp_dispatch_claimed_at:new Date().toISOString()};
    historyOverride = [{...refund,date_created:new Date(Date.now()-10*60000).toISOString()}];
    assert.equal((await inspectMercadoPagoRefund(delayed)).matches.length,0);
    historyOverride = undefined;
    refundedOverride = 0;
    await assert.rejects(bind(),/refund_needs_reconciliation/);
    refundedOverride = undefined;
    historyOverride = [refund,nextRefund];
    assert.equal((await inspectMercadoPagoRefund(lost)).canReview,false);
    await assert.rejects(bind(),/refund_needs_reconciliation/);
    historyOverride = [{...refund,date_created:new Date(Date.now()-3600000).toISOString()}];
    await assert.rejects(bind(),/refund_needs_reconciliation/);
    historyOverride = undefined;
    for (const wrong of [{amount:1},{live_mode:true},{collector_id:7777},{currency_id:'USD'},
      {payment_id:'45678'},{external_reference:next.id},{status:'pending'},{date_created:'invalid'}]) {
      detailOverride = wrong;
      await assert.rejects(bind(), /provider_refund_mismatch/);
    }
    detailOverride = {};
    assert.equal(reviewed,0);
    assert.deepEqual(await bind(),first);
    assert.equal(reviewed,1);
    assert.equal(posts,1);
    refundedOverride=0;
    assert.deepEqual(await reconcileMercadoPagoKnownRefund(),{failed:true});
    refundedOverride=undefined;
    assert.deepEqual(await reconcileMercadoPagoKnownRefund(),{failed:false});
    assert.equal(posts, 1);

    // A known full late refund and a duplicate charge refund are GET-only.
    for (fullRecovery of [false,true]) {
      refundedOverride=200;
      historyOverride=[{...refund,amount:200,live_mode:true}];
      assert.deepEqual(await reconcileMercadoPagoKnownRefund(),{failed:true});
      historyOverride=[{...refund,amount:200}];
      assert.deepEqual(await reconcileMercadoPagoKnownRefund(),{failed:false});
      assert.equal(posts,1);
    }
    historyOverride=undefined;
    fullRecovery=undefined;
    refundedOverride=undefined;

    // A further participant refund can only be sent after matching every
    // prior refund and the cumulative refunded amount to the original payment.
    active = next;
    await assert.rejects(executeMercadoPagoRefund({...next, known_refunds: {}}), /refund_needs_reconciliation/);
    await assert.rejects(executeMercadoPagoRefund({...next, known_refunds: {[String(refund.id)]: 9999}}), /refund_needs_reconciliation/);
    refundedOverride = 101;
    await assert.rejects(executeMercadoPagoRefund(next), /refund_needs_reconciliation/);
    refundedOverride = undefined;
    await assert.rejects(executeMercadoPagoRefund({...next, amount: 10001}), /refund_needs_reconciliation/);
    assert.equal(posts, 1);
    assert.deepEqual(await executeMercadoPagoRefund(next), { refund: String(nextRefund.id), status: 'succeeded' });
    assert.deepEqual(await executeMercadoPagoRefund({...next, provider_refund_id: String(nextRefund.id)}),
      { refund: String(nextRefund.id), status: 'succeeded' });
    assert.equal(posts, 2);
  } finally {
    globalThis.fetch = nativeFetch;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});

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
  const credential = { organizer_id: actor, live_mode: false, collector_id: account, expires_at: new Date(Date.now() + 600_000).toISOString(),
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

Deno.test('sandbox refund observations distinguish provider rejection from transport while preserving the request identity', async () => {
  const saved = globalThis.fetch;
  const requestId = crypto.randomUUID();
  try {
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      assert.equal(request.method, 'POST');
      assert.equal(request.url, 'https://api.mercadopago.com/v1/payments/123456789/refunds');
      assert.equal(request.headers.get('X-Idempotency-Key'), requestId);
      assert.deepEqual(await request.json(), { amount: 100 });
      return Response.json({ error: 'bad_request', message: 'Private buyer example@example.invalid',
        cause: [{ code: 3024, description: 'Secret buyer description' }, { code: 'untrusted text' }] }, { status: 400 });
    };
    await assert.rejects(submitMercadoPagoRefund('APP_USR-sandbox', '123456789', { amount: 100 }, requestId), (error: unknown) => {
      assert(error instanceof HttpError);
      assert.equal(error.code, 'mercadopago_provider_unavailable');
      assert.deepEqual(error.diagnostic, { providerStatus: 400, providerError: 'bad_request', providerCauseCodes: ['3024'] });
      return true;
    });
    globalThis.fetch = () => { throw new TypeError('private transport details'); };
    await assert.rejects(submitMercadoPagoRefund('APP_USR-sandbox', '123456789', { amount: 100 }, requestId), (error: unknown) => {
      assert(error instanceof HttpError);
      assert.equal(error.code, 'mercadopago_provider_unavailable');
      assert.deepEqual(error.diagnostic, { providerStatus: 0, providerError: 'transport_error' });
      return true;
    });
  } finally {
    globalThis.fetch = saved;
  }
});
