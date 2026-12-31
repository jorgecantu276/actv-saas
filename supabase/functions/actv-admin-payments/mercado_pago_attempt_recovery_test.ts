import { strict as assert } from 'node:assert';
import { encryptOAuthSecret, oauthKey, oauthRandom } from '../_shared/payments/mercado-pago/mercado-pago-oauth-crypto.ts';
import { adminPaymentsHandler } from './index.ts';

Deno.test('expired sandbox payment is inspected, canceled once and recovered after a lost cancellation response', async () => {
  const actor = crypto.randomUUID(), orderId = crypto.randomUUID(), attemptId = crypto.randomUUID();
  const collector = '12345678', paymentId = '123456789';
  const key = oauthRandom();
  const env = { ACTV_APP_URL: 'https://fixture.invalid', ACTV_STRIPE_MODE: 'test',
    ACTV_MP_OAUTH_CLIENT_ID: '12345678', ACTV_MP_OAUTH_CLIENT_SECRET: 'fixture',
    ACTV_MP_OAUTH_REDIRECT_URL: 'https://fixture.invalid/api/mercadopago/callback', ACTV_MP_OAUTH_ENCRYPTION_KEY: key,
    SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key' };
  const original = globalThis.fetch;
  const saved = new Map(Object.keys(env).map(name => [name, Deno.env.get(name)]));
  const credential = { organizer_id: actor, live_mode: false, collector_id: collector, public_key: 'fixture-public',
    expires_at: new Date(Date.now() + 1_000_000).toISOString(),
    access_ciphertext: await encryptOAuthSecret('TEST-seller-key', oauthKey(key), actor, false) };
  const row = { order_id: orderId, id: attemptId, collector, amount: 10000, expected_fee: 0,
    created_at: new Date(Date.now() - 60 * 86_400_000).toISOString(), expires_at: new Date(Date.now() - 600_000).toISOString(),
    order_state: 'pending', state: 'action_required', payment_id: paymentId as string | null,
    notice_payment_id: null, notice_version: 0, reference_recovery_payment_id: null, has_capture: false, resolution_requested: false, resolution_status: null as string | null };
  let captured = false, status = 'pending', mismatched = false, puts = 0, begins = 0, finishes = 0;
  let invalidPaging = false, malformedRefund = false, queues = 0, queueAllowed = true;
  try {
    for (const [name, value] of Object.entries(env)) Deno.env.set(name, value);
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init), url = new URL(request.url);
      if (url.pathname === '/auth/v1/user') return Response.json({ id: actor });
      switch (url.pathname.split('/').at(-1)) {
        case 'actv_read_mp_attempt_for_review':
          assert.deepEqual(await request.json(), { p_operator: actor, p_order: orderId, p_attempt: attemptId });
          return Response.json(row);
        case 'actv_mp_oauth_credentials': return Response.json(credential);
        case 'actv_queue_mp_verified_reference':
          queues++;
          assert.deepEqual(await request.json(), { p_operator: actor, p_order: orderId, p_attempt: attemptId,
            p_payment: paymentId, p_notice_version: 0, p_reason: 'Referencia del vendedor' });
          return Response.json(queueAllowed);
        case 'actv_begin_mp_expired_attempt_resolution':
          begins++;
          assert.equal((await request.json()).p_reason, 'Prueba de cancelación');
          row.resolution_requested = true;
          return Response.json(true);
        case 'actv_finish_mp_expired_attempt_resolution':
          finishes++;
          assert.deepEqual(await request.json(), { p_operator: actor, p_order: orderId, p_attempt: attemptId,
            p_payment: paymentId, p_status: 'cancelled' });
          row.state = 'rejected'; row.order_state = 'closed'; row.resolution_status = 'cancelled';
          return Response.json(true);
      }
      assert.equal(url.origin, 'https://api.mercadopago.com');
      if (url.pathname === '/v1/payments/search') {
        assert.equal(url.searchParams.get('external_reference'), attemptId);
        assert.equal(url.searchParams.get('begin_date'), new Date(Date.parse(row.created_at) - 86_400_000).toISOString());
        return Response.json({ paging: { total: 0, offset: invalidPaging ? 1 : 0 }, results: [] });
      }
      assert.equal(url.pathname, '/v1/payments/' + paymentId);
      if (request.method === 'PUT') {
        assert.equal(row.resolution_requested, true);
        assert.deepEqual(await request.json(), { status: 'cancelled' });
        puts++; status = 'cancelled';
        throw new TypeError('Response lost after cancellation');
      }
      assert.equal(request.method, 'GET');
      return Response.json({ id: paymentId, collector_id: mismatched ? '99999999' : collector, external_reference: attemptId,
        currency_id: 'MXN', transaction_amount: 100, transaction_amount_refunded: 0, installments: 1,
        live_mode: false, payment_type_id: 'credit_card', status,
        status_detail: status === 'pending' ? 'pending_challenge' : 'by_collector', captured,
        fee_details: [], refunds: malformedRefund ? [{ id: 'wrong' }] : [], payer: { email: 'private@example.invalid' } });
    };
    const run = (action: string, extra = {}) => adminPaymentsHandler(new Request('https://fixture.invalid', {
      method: 'POST', headers: { authorization: 'Bearer synthetic-session' },
      body: JSON.stringify({ action, orderId, attemptId, ...extra }),
    }));
    const resolution = { reason: 'Prueba de cancelación', confirmed: true };
    row.payment_id = null;
    const unmatched = await (await run('inspect-mp-attempt')).json();
    assert.equal(unmatched.matched, false);
    assert.equal(unmatched.canResolve, false);
    const manuallyInspected = await (await run('inspect-mp-attempt',{paymentId})).json();
    assert.equal(manuallyInspected.matched,true);assert.equal(manuallyInspected.canQueueReference,true);
    const originalReference = { paymentId, reason: 'Referencia del vendedor', confirmed: true };
    mismatched = true;
    assert.equal((await run('queue-mp-original-reference',originalReference)).status,409);
    assert.equal(queues,0);
    mismatched = false;
    queueAllowed = false;
    assert.equal((await run('queue-mp-original-reference',originalReference)).status,409);
    queueAllowed = true;
    assert.deepEqual(await (await run('queue-mp-original-reference',originalReference)).json(),{status:'queued',paymentId});
    assert.equal(queues,2);assert.equal(puts,0);
    assert.equal((await run('resolve-expired-mp-attempt', resolution)).status, 409);
    invalidPaging = true;
    assert.equal((await run('inspect-mp-attempt')).status, 503);
    invalidPaging = false;
    const created = row.created_at;
    row.created_at = new Date(Date.now() - 400 * 86_400_000).toISOString();
    assert.equal((await run('inspect-mp-attempt')).status, 409);
    row.created_at = created; row.payment_id = paymentId;
    mismatched = true;
    assert.equal((await run('resolve-expired-mp-attempt', resolution)).status, 409);
    mismatched = false; captured = true;
    assert.equal((await run('resolve-expired-mp-attempt', resolution)).status, 409);
    const held = await (await run('inspect-mp-attempt')).json();
    assert.equal(held.captureConflict,true);
    assert.equal(held.canResolve,false);
    assert.equal(held.observation.feeEvidence,'missing');
    captured = false;
    const inspected = await (await run('inspect-mp-attempt')).json();
    assert.equal(inspected.canResolve, true);
    row.order_state='closed';row.state='rejected';
    assert.equal((await (await run('inspect-mp-attempt')).json()).canResolve,false);
    assert.equal((await run('resolve-expired-mp-attempt',resolution)).status,409);
    assert.equal(begins,0);assert.equal(puts,0);assert.equal(finishes,0);
    row.order_state='pending';row.state='action_required';
    assert.equal(inspected.observation.fee, null);
    assert.equal(inspected.observation.captured, false);
    assert(!JSON.stringify(inspected).includes('private@example.invalid'));
    malformedRefund = true;
    assert.equal((await (await run('inspect-mp-attempt')).json()).observation.refunds, null);
    malformedRefund = false;
    assert.equal(begins, 0); assert.equal(puts, 0);
    assert.equal((await run('resolve-expired-mp-attempt', { ...resolution, confirmed: false })).status, 400);
    for (let replay = 0; replay < 2; replay++) {
      const response = await run('resolve-expired-mp-attempt', resolution);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: 'closed', providerStatus: 'cancelled', paymentId });
    }
    assert.equal(puts,1);assert.equal(begins,1);assert.equal(finishes,1);
    status = 'pending';
    assert.equal((await (await run('inspect-mp-attempt')).json()).canResolve,false);
    assert.equal((await run('resolve-expired-mp-attempt',resolution)).status,409);
    assert.equal(puts,1);assert.equal(begins,1);assert.equal(finishes,1);
    status = 'cancelled';
    // No live servicing origin has been configured. Both actions must fail closed before any seller call.
    Deno.env.set('ACTV_STRIPE_MODE', 'live');
    assert.equal((await run('inspect-mp-attempt')).status, 503);
    assert.equal((await run('resolve-expired-mp-attempt', resolution)).status, 503);
    assert.equal(puts, 1);
  } finally {
    globalThis.fetch = original;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
