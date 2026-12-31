import { verifySellerRouting } from './ownership-edge.ts';
// Local staging only. Real Edge handlers and Postgres, synthetic provider HTTP.
import assert from 'node:assert/strict';
import pg from 'npm:pg@8.23.1';
import { checkoutHandler } from '../../supabase/functions/actv-checkout/index.ts';
import { webhookHandler } from '../../supabase/functions/actv-stripe-webhook/index.ts';
import { Stripe, stripeElementsAvailable } from '../../supabase/functions/_shared/payments/stripe/stripe.ts';
import { webhookHandler as mercadoPagoWebhook } from '../../supabase/functions/actv-mercadopago-webhook/index.ts';
import { reconciliationHandler as reconcileMercadoPago } from '../../supabase/functions/actv-mercadopago-reconcile/index.ts';
import { encryptOAuthSecret } from '../../supabase/functions/_shared/payments/mercado-pago/mercado-pago-oauth-crypto.ts';

const address = new URL(Deno.env.get('ACTV_STAGING_DB') ?? 'postgresql://postgres@127.0.0.1:55432/actv_payment_staging');
assert(['127.0.0.1','localhost'].includes(address.hostname) && address.pathname === '/actv_payment_staging');
const db = new pg.Pool({ connectionString: address.href, max: 32 });
const testSecret = 'whsec_local_staging_edge_fixture';
const testApiKey = 'sk_test_local_staging_edge_fixture';
const account = 'acct_stagingfixture';
const provider = new Stripe(testApiKey);
const eventId = crypto.randomUUID();
const fixtures = new Map<string, Record<string, unknown>>();
const originalFetch = globalThis.fetch;
const mpSellerToken = 'APP_USR-staging-seller-fixture';
const mpCollector = '86206342';
const mpPaymentId = '234567890';
const mpCase = '233000061680860001';
const mpSigningSecret = 'mercado-pago-signing-secret-fixture';
const mpWorkerSecret = 'mercado-pago-reconciliation-worker-fixture';
let mpAttempt: string | undefined;
let mpPosts = 0;
let mpCaptured = false;
let claimBarrier: (() => Promise<void>) | undefined;
let mpRefunded = false;
let stripeIntentPosts = 0;
const payoutId = 'po_detail201';
let interruptPayout = true;
const payoutLines = Array.from({ length: 201 }, (_, i) => ({
  id: 'txn_detail_' + i, source: null, amount: 100, fee: 3, net: 97, currency: 'mxn',
}));

const rpcArguments: Record<string, string[]> = {
  actv_guest_order_participants: ['p_order_id','p_status_token'],
  actv_guest_checkout_status: ['p_order_id','p_status_token','p_live_mode'],
  actv_guest_payment_receipt: ['p_order_id','p_status_token','p_live_mode'],
  actv_record_worker_health: ['p_live_mode','p_worker','p_healthy'],
  actv_guest_race_info: ['p_event_id'],
  actv_public_race_info: ['p_slug','p_live_mode'],
  actv_catalog: ['p_event_id','p_slug'],
  actv_claim_mp_settlement: ['p_live_mode'],
  actv_finish_mp_settlement: ['p_live_mode','p_order','p_lease','p_observation'],
  actv_mp_oauth_credentials: ['p_event_id','p_order_id','p_live_mode'],
  actv_mp_direct_available: ['p_event_id','p_collector_id','p_live_mode'],
  actv_reserve_mp_direct: ['p_event_id','p_request_id','p_items','p_buyer_email','p_collector_id','p_live_mode'],
  actv_recover_mp_direct: ['p_request_id','p_event_id','p_live_mode'],
  actv_mp_direct_status: ['p_order_id','p_status_token'],
  actv_acquire_mp_dispatch: ['p_order_id','p_live_mode'],
  actv_prepare_mp_direct: ['p_order_id'],
  actv_claim_mp_dispatch: ['p_order_id','p_attempt_id','p_live_mode'],
  actv_reject_mp_submission: ['p_attempt_id','p_live_mode'],
  actv_record_mp_direct_notice: ['p_attempt_id','p_payment_id','p_live_mode','p_challenge_url','p_challenge_request'],
  actv_queue_bound_mp_direct_notice: ['p_payment_id','p_live_mode'],
  actv_queue_mp_chargeback: ['p_case','p_payment','p_collector'],
  actv_mp_confirm_foreign_notice: ['p_attempt_id','p_payment_id','p_notice_version'],
  actv_queue_mp_verified_reference: ['p_operator','p_order','p_attempt','p_payment','p_notice_version','p_reason'],
  actv_claim_mp_chargeback: [],
  actv_record_mp_dispatch_result: ['p_request','p_attempt','p_refund','p_status'],
  actv_bind_mp_reviewed_refund: ['p_operator','p_order','p_request','p_attempt','p_payment','p_refund','p_amount','p_items','p_created','p_case','p_status'],
  actv_claim_mp_known_refund: [],
  actv_defer_mp_direct_lookup: ['p_attempt_id','p_checked_at','p_notice_version','p_failure','p_wait'],
  actv_defer_mp_chargeback: ['p_case','p_version','p_lease','p_error','p_wait'],
  actv_defer_mp_refund_lookup: ['p_request','p_refund','p_lease','p_wait'],
  actv_note_mp_chargeback: ['p_case','p_version','p_lease','p_error'],
  actv_apply_mp_chargeback: ['p_case','p_version','p_lease','p_collector','p_payments','p_coverage'],
  actv_claim_mp_direct: ['p_order_id','p_live_mode'],
  actv_close_expired_mp_orders: ['p_limit'],
  actv_note_mp_direct_lookup: ['p_attempt_id','p_checked_at','p_notice_version','p_failure'],
  actv_note_mp_submission_outcome: ['p_attempt_id','p_live_mode','p_outcome','p_http_status','p_provider_error','p_cause_codes'],
  actv_apply_mp_direct: ['p_attempt_id','p_payment_id','p_state','p_refunded','p_fee','p_notice_version'],
  actv_mp_attempt_state: ['p_order_id'],
  actv_authorize_provider_attempt: ['p_order_id','p_kind','p_attempt'],
  actv_create_order: ['p_event_id','p_request_id','p_channel','p_items','p_operator','p_relay','p_buyer_email','p_live_mode'],
  actv_reserve_stripe_elements: ['p_event_id','p_request_id','p_items','p_buyer_email','p_live_mode'],
  actv_recover_stripe_elements: ['p_request_id','p_event_id','p_live_mode'],
  actv_attach_stripe_elements: ['p_order_id','p_account_id','p_live_mode','p_payment_id'],
  actv_claim_stripe_elements_check: ['p_order_id'],
  actv_order_status: ['p_order_id','p_status_token','p_operator'],
  actv_record_payout_import: ['p_account_id','p_live_mode','p_payout_id','p_amount','p_currency','p_state','p_lines','p_automatic','p_final_count','p_final_net'],
  actv_attach_provider: ['p_order_id','p_account_id','p_live_mode','p_session_id','p_payment_id'],
  actv_receive_stripe_event: ['p_account_id','p_live_mode','p_event_id','p_type','p_object_id','p_order_id'],
  actv_read_order: ['p_order_id'],
  actv_confirm_stripe: ['p_order_id','p_account_id','p_live_mode','p_payment_id','p_amount','p_currency','p_session_id','p_charge_id'],
  actv_finish_stripe_event_retry: ['p_account_id','p_live_mode','p_event_id','p_lease','p_failure_code'],
};

for (const [key, value] of Object.entries({
  ACTV_STRIPE_MODE:'test', ACTV_STRIPE_SECRET_KEY:testApiKey, ACTV_STRIPE_WEBHOOK_SECRET:testSecret,
  SUPABASE_URL:'https://staging-fixture.invalid', SUPABASE_SECRET_KEYS:'{"default":"fixture"}',
  ACTV_APP_URL:'http://localhost:3000',
})) Deno.env.set(key,value);

let rpcCalls = 0;
async function rpcResponse(path: string, request: Request) {
  const name = path.split('/').at(-1)!;
  assert(name in rpcArguments, name);
  rpcCalls++;
  const data = await request.json();
  if (name === 'actv_claim_mp_direct' && claimBarrier) await claimBarrier();
  // The chargeback RPC takes a PostgreSQL text array. Other array inputs here are JSONB.
  const values = rpcArguments[name].map(key =>
    Array.isArray(data[key]) && !['p_payments','p_cause_codes'].includes(key) ? JSON.stringify(data[key]) : data[key] ?? null
  );
  const sql = `select public.${name}(${values.map((_, index) => '$'+(index+1)).join(',')}) as result`;
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query('set local role service_role');
    const result = (await client.query(sql, values)).rows[0].result;
    await client.query('commit');
    return Response.json(result ?? null);
  } catch (error) {
    await client.query('rollback');
    const details = error as { code?: string; message?: string };
    return Response.json({ code:details.code, message:details.message }, { status:400 });
  } finally {
    client.release();
  }
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === 'staging-fixture.invalid') return await rpcResponse(url.pathname, request);
  if (url.hostname === 'api.mercadopago.com') {
    assert.equal(request.headers.get('authorization'), 'Bearer ' + mpSellerToken);
    if (url.pathname === '/users/me') return Response.json({ id: mpCollector, country_id: 'MX', tags: ['test_user'] });
    if (url.pathname === '/v1/payments' && request.method === 'POST') {
      mpPosts++;
      const payload = await request.json();
      mpAttempt = payload.external_reference;
      assert.equal(request.headers.get('x-idempotency-key'), mpAttempt);
      assert.equal(payload.transaction_amount, 350);
      assert.equal(payload.application_fee, 15);
      assert.equal(new URL(payload.notification_url).searchParams.get('attempt_id'), mpAttempt);
      if (payload.token === 'invalid-fixture-token') {
        return Response.json({ error: 'bad_request', cause: [{ code: 2062 }] }, { status: 400 });
      }
      throw new TypeError('Provider received payment creation but the response was lost');
    }
    if (url.pathname === '/v1/payments/search') {
      assert.equal(url.searchParams.get('external_reference'), mpAttempt);
      return Response.json({ paging: { total: 1, offset: 0, limit: 2 }, results: [{ id: mpPaymentId }] });
    }
    if (url.pathname === '/v1/chargebacks/' + mpCase) {
      assert.equal(request.headers.get('x-caller-id'), String(mpCollector));
      return Response.json({ id: mpCase, currency: 'MXN', live_mode: false, payments: [Number(mpPaymentId)], coverage_applied: null });
    }
    assert.equal(url.pathname, '/v1/payments/' + mpPaymentId);
    return Response.json({
      id: mpPaymentId, collector_id: mpCollector, external_reference: mpAttempt,
      live_mode: false, currency_id: 'MXN', transaction_amount: 350, installments: 1,
      payment_type_id: 'credit_card', captured: mpCaptured,
      status: mpRefunded ? 'refunded' : mpCaptured ? 'approved' : 'pending',
      status_detail: mpRefunded ? 'refunded' : mpCaptured ? 'accredited' : 'pending_challenge',
      transaction_amount_refunded: mpRefunded ? 350 : 0,
      three_ds_info: mpCaptured ? undefined : {
        external_resource_url: 'https://bank.fixture.invalid/challenge', creq: 'Y2hhbGxlbmdl',
      },
      fee_details: [{ type: 'application_fee', amount: 15 }],
    });
  }
  assert.equal(url.hostname,'api.stripe.com');
  assert.equal(request.headers.get('stripe-account'),account);
  if (url.pathname === '/v1/payouts/' + payoutId) {
    return Response.json({ id: payoutId, amount: 201 * 97, currency: 'mxn', status: 'paid',
      automatic: true, reconciliation_status: 'completed', livemode: false });
  }
  if (url.pathname === '/v1/balance_transactions') {
    assert.equal(url.searchParams.get('payout'), payoutId);
    const cursor = url.searchParams.get('starting_after');
    const offset = cursor ? payoutLines.findIndex(line => line.id === cursor) + 1 : 0;
    if (cursor) assert(offset > 0);
    if (interruptPayout && offset === 100) {
      return Response.json({ error: { type: 'invalid_request_error', message: 'Synthetic interrupted page' } }, { status: 400 });
    }
    const data = payoutLines.slice(offset, offset + 100);
    return Response.json({ object: 'list', url: '/v1/balance_transactions', data, has_more: offset + data.length < payoutLines.length });
  }
  if (url.pathname === '/v1/payment_intents' && request.method === 'POST') {
    stripeIntentPosts++;
    const form = new URLSearchParams(await request.text());
    const order = form.get('metadata[actv_order_id]')!;
    assert.equal(request.headers.get('idempotency-key'), 'actv-elements-' + order);
    assert.equal(form.get('metadata[actv_flow]'), 'elements');
    assert.equal(form.get('amount'), '35000');
    assert.equal(form.get('application_fee_amount'), '1500');
    const id = 'pi_' + order.replaceAll('-', '');
    const fixture = {
      id, amount:35000, amount_received:0, currency:'mxn', application_fee_amount:1500,
      client_secret:id + '_secret_fixture', livemode:false, status:'requires_payment_method',
      metadata:{ actv_order_id:order, actv_channel:'online', actv_flow:'elements' },
    };
    fixtures.set(id, fixture);
    return Response.json(fixture);
  }
  if (url.pathname.startsWith('/v1/payment_intents/')) {
    const fixture = fixtures.get(url.pathname.split('/').at(-1)!);
    assert(fixture, 'PaymentIntent fixture must exist');
    return Response.json(fixture);
  }
  if (url.pathname === '/v1/checkout/sessions' && request.method === 'POST') {
    const form = new URLSearchParams(await request.text());
    const order = form.get('client_reference_id')!;
    const amount = Number(form.get('line_items[0][price_data][unit_amount]'));
    assert.equal(amount,35000);
    assert.equal(form.get('payment_intent_data[application_fee_amount]'),'1500');
    assert.equal(request.headers.get('idempotency-key'),`actv-checkout-${order}`);
    const suffix = order.replaceAll('-','');
    const metadata = { actv_order_id:order,actv_channel:'online' };
    const session = {
      id:`cs_test_${suffix}`,mode:'payment',livemode:false,client_reference_id:order,metadata,
      amount_total:amount,currency:'mxn',url:`https://checkout.stripe.com/c/pay/cs_test_${suffix}`,
    };
    fixtures.set(session.id, {
      ...session,status:'complete',payment_status:'paid',
      payment_intent:{
        id:`pi_${suffix}`,status:'succeeded',metadata,livemode:false,amount,amount_received:amount,currency:'mxn',
        latest_charge:{
          id:`ch_${suffix}`,captured:true,paid:true,livemode:false,currency:'mxn',amount_captured:amount,
          payment_intent:`pi_${suffix}`,payment_method_details:{type:'card'},amount_refunded:0,disputed:false,
        },
      },
    });
    return Response.json({ ...session,status:'open',payment_status:'unpaid',payment_intent:null });
  }
  const sessionId = url.pathname.split('/').at(-1);
  const fixture = fixtures.get(sessionId ?? '');
  assert(fixture, `Unrecognized Stripe fixture: ${url.pathname}`);
  if (![...url.searchParams.values()].includes('payment_intent.latest_charge')) {
    return Response.json({ ...fixture,status:'open',payment_status:'unpaid',payment_intent:null });
  }
  return Response.json(fixture);
};

function post(path: string, data: object, headers?: HeadersInit) {
  return new Request(`http://localhost/${path}`, { method:'POST',body:JSON.stringify(data),headers });
}
async function checkout(data: object) {
  const response = await checkoutHandler(post('checkout',data));
  const result = await response.json();
  assert(response.ok, JSON.stringify(result));
  return result;
}
async function sendEvent(event: object) {
  const raw = JSON.stringify(event);
  const signature = await provider.webhooks.generateTestHeaderStringAsync({ payload:raw,secret:testSecret });
  const response = await webhookHandler(post('webhook',event,{ 'stripe-signature':signature }));
  const result = await response.json();
  assert(response.ok, JSON.stringify(result));
  return result;
}
async function delivery(orderId: string) {
  const { id, metadata } = fixtures.get(`cs_test_${orderId.replaceAll('-','')}`)!;
  const event = { id:`evt_${orderId.replaceAll('-','')}`, account, type:'checkout.session.completed',
    livemode:false, data:{ object:{ id,metadata } } };
  return sendEvent(event);
}

async function verifyPayoutImport() {
  const event = { id: 'evt_detail201', account, type: 'payout.reconciliation_completed',
    livemode: false, data: { object: { id: payoutId } } };
  const client = await db.connect();
  const report = async () => {
    const { rows } = await client.query(`select s->>'state' as state,s->>'detail_state' as detail,
      (s->>'detail_line_count')::int as lines,(s->>'lines_total')::int as net,(s->>'variance')::int as variance
      from jsonb_array_elements(public.actv_reconciliation(current_date-1,current_date+1)->'settlements') s
      where s->>'payout_id'=$1`, [payoutId]);
    assert.equal(rows.length, 1);
    return rows[0];
  };
  try {
    await client.query("select set_config('request.jwt.claim.sub',(select id::text from perfiles where email='cashier@example.invalid'),false)");
    await assert.rejects(sendEvent(event), /webhook_processing_pending/);
    assert.deepEqual(await report(), { state: 'paid', detail: 'incomplete', lines: 100, net: null, variance: null });
    interruptPayout = false;
    await db.query('update actv_payments.provider_events set retry_after=now() where account_id=$1 and not live_mode and event_id=$2', [account,event.id]);
    await sendEvent(event);
    assert.deepEqual(await report(), { state: 'paid', detail: 'complete', lines: 201, net: 201 * 97, variance: 0 });
    assert.equal((await sendEvent(event)).duplicate, true);
    assert.equal((await report()).lines, 201);
    // A retained sender correcting a previously verified line must invalidate the old proof.
    const corrected = { ...payoutLines[0], fee: 5, net: 95 };
    await client.query("select public.actv_record_settlement($1,false,$2,$3,'mxn','paid',$4::jsonb)",
      [account,payoutId,201 * 97,JSON.stringify([corrected])]);
    assert.deepEqual(await report(), { state: 'paid', detail: 'incomplete', lines: 201, net: null, variance: null });
    console.log('Stripe payout import: interruption at 100, complete replay at 201, duplicate safe, stale detail invalidated.');
  } finally {
    await client.query('reset request.jwt.claim.sub');
    client.release();
  }
}

async function verifyIntegratedPayment() {
  const race = crypto.randomUUID();
  await db.query(`insert into eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,
    folio_inicial,cupo_maximo) values($1,'Carrera Elements',current_date+7,'ACTV','5k','Individual',350,1,1)`,[race]);
  await db.query(`insert into actv_payments.events(event_id,organizer_id,online_enabled,sandbox_fee_per_folio)
    values($1,'00000000-0000-4000-8000-000000000ac7',true,1500)`,[race]);
  const request = { eventId:race, idempotencyKey:crypto.randomUUID() };
  const reservation = { action:'reserve_elements',...request,buyerEmail:'elements@example.invalid',
    participants:[{ nombre:'Participante',apellido:'Sintético',telefono:'8685550100',
      telefono_emergencia:'8685550101',talla_playera:'M',package:1 }] };
  Deno.env.set('ACTV_STRIPE_SECRET_KEY', 'sk_live_mismatched_mode_fixture');
  try {
    assert.equal(stripeElementsAvailable(), false);
    assert.equal((await checkoutHandler(post('checkout', reservation))).status, 503);
    assert.equal((await db.query('select count(*)::int as n from actv_payments.orders where event_id=$1', [race])).rows[0].n, 0);
  } finally {
    Deno.env.set('ACTV_STRIPE_SECRET_KEY', testApiKey);
  }
  const reserved = await checkout(reservation);
  assert.equal(reserved.status,'pending');
  assert.deepEqual(reserved.folios,[]);
  const recovered = await checkout({ action:'recover_elements',...request });
  assert.equal(recovered.orderId,reserved.orderId);
  assert.equal(recovered.orderToken,reserved.orderToken);
  const credentials = { orderId:reserved.orderId,orderToken:reserved.orderToken };
  const opened = await checkout({ action:'open_elements',...credentials });
  const intent = 'pi_' + reserved.orderId.replaceAll('-','');
  assert.equal(opened.payment.clientSecret,intent + '_secret_fixture');
  const bound = (await db.query('select provider_payment_id from actv_payments.orders where id=$1',[reserved.orderId])).rows[0];
  assert.equal(bound.provider_payment_id,intent);
  const fixture = fixtures.get(intent)!;
  const initialPosts = stripeIntentPosts;
  fixture.status = 'processing';
  const uncertain = await checkout({ action:'open_elements',...credentials });
  assert.equal(uncertain.status,'pending');
  assert.equal(uncertain.payment,undefined);
  assert.deepEqual(uncertain.folios,[]);
  fixture.status = 'requires_payment_method';
  assert.equal((await checkout({ action:'open_elements',...credentials })).payment.clientSecret, opened.payment.clientSecret);
  Object.assign(fixture,{ status:'succeeded',amount_received:35000,latest_charge:{
    id:'ch_' + intent.slice(3),captured:true,paid:true,livemode:false,currency:'mxn',amount_captured:35000,
    payment_intent:intent,payment_method_details:{ type:'card' },amount_refunded:0,disputed:false,
  } });
  const event = { id:'evt_' + intent.slice(3),account,type:'payment_intent.succeeded',
    livemode:false,data:{ object:{ id:intent,metadata:fixture.metadata } } };
  const issued = await checkout({ action:'open_elements',...credentials });
  assert.equal(issued.status,'issued');
  assert.equal(issued.folios.length,1);
  await sendEvent(event);
  assert.equal((await sendEvent(event)).duplicate,true);
  assert.deepEqual((await checkout({ action:'status',...credentials })).folios,issued.folios);
  assert.equal(stripeIntentPosts,initialPosts);
  assert.equal((await db.query('select count(*)::int as n from actv_payments.captures where order_id=$1', [reserved.orderId])).rows[0].n,1);
  console.log('[edge-postgres] Stripe resumed one PaymentIntent after uncertainty and recovered one folio before webhook replay');
}

async function verifyMercadoPagoPayment() {
  const organizer = crypto.randomUUID();
  const race = crypto.randomUUID();
  const slug = 'mercado-pago-edge-' + race;
  const key = new Uint8Array(32);
  const environment = {
    ACTV_APP_URL: 'https://staging-site.fixture.invalid',
    ACTV_MP_OAUTH_CLIENT_ID: '12345678',
    ACTV_MP_OAUTH_CLIENT_SECRET: 'fixture-only',
    ACTV_MP_OAUTH_REDIRECT_URL: 'https://staging-site.fixture.invalid/api/mercadopago/callback',
    ACTV_MP_OAUTH_ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    ACTV_MP_TEST_WEBHOOK_SECRET: mpSigningSecret,
    ACTV_MP_TEST_WEBHOOK_URL: 'https://staging-fixture.invalid/functions/v1/actv-mercadopago-webhook',
    ACTV_MP_RECONCILE_SECRET: mpWorkerSecret,
  };
  for (const [name, value] of Object.entries(environment)) Deno.env.set(name, value);
  await db.query("insert into actv_payments.organizers(id,name,payment_provider_preference) values($1,'Edge fixture','mercadopago')", [organizer]);
  await db.query(`insert into eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,
    folio_inicial,cupo_maximo) values($1,'Carrera Mercado Pago',current_date+7,'ACTV','5k','Individual',350,1,1)`, [race]);
  await db.query(`insert into actv_payments.events(event_id,organizer_id,slug,mercadopago_enabled,sandbox_fee_per_folio,online_provider)
    values($1,$2,$3,true,1500,'mercadopago')`, [race, organizer, slug]);
  await db.query(`insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready)
    values($1,false,$2,true)`, [organizer, mpCollector]);
  const access = await encryptOAuthSecret(mpSellerToken, key, organizer, false);
  const refresh = await encryptOAuthSecret('fixture-refresh-token', key, organizer, false);
  await db.query(`insert into actv_payments.mercadopago_credentials
    (organizer_id,live_mode,collector_id,public_key,access_ciphertext,refresh_ciphertext,expires_at)
    values($1,false,$2,'APP_USR-fixture-public-key',$3,$4,now()+interval '1 hour')`, [organizer, mpCollector, access, refresh]);
  const request = { eventId: race, idempotencyKey: crypto.randomUUID() };
  const reserved = await checkout({ action:'reserve_mp', ...request, buyerEmail:'mercado-pago@example.invalid',
    participants:[{ nombre:'Participante', apellido:'Sintético', telefono:'8685550100',
      telefono_emergencia:'8685550101', talla_playera:'M', package:1 }] });
  assert.equal(reserved.provider, 'mercadopago');
  assert.deepEqual(reserved.folios, []);
  assert.equal((await checkout({ action:'recover_mp', ...request })).orderId, reserved.orderId);
  const credentials = { orderId:reserved.orderId, orderToken:reserved.orderToken };
  const invalid = await checkout({ action:'submit_mp', ...credentials, cardToken:'invalid-fixture-token', method:'visa' });
  assert.equal(invalid.mercadoPago.cardInputRejected,true);
  assert.equal(invalid.mercadoPago.retryAllowed,true);
  assert.deepEqual(invalid.folios,[]);
  const rejectedAttempt = mpAttempt;
  const paymentInput = { action:'submit_mp', ...credentials, cardToken:'fixture-card-token', method:'visa' };
  assert.equal((await checkoutHandler(post('checkout', paymentInput))).status,503);
  assert.notEqual(mpAttempt,rejectedAttempt);
  const diagnostics = (await db.query(`select id,state,submission_outcome,submission_http_status,submission_provider_error,
    submission_cause_codes,submission_observed_at from actv_payments.mercadopago_attempts
    where id=any($1::uuid[])`, [[rejectedAttempt,mpAttempt]])).rows;
  const definite=diagnostics.find((row: { id:string })=>row.id===rejectedAttempt);
  const uncertain=diagnostics.find((row: { id:string })=>row.id===mpAttempt);
  assert(definite?.submission_observed_at && uncertain?.submission_observed_at);
  assert.equal(definite.state,'rejected'); assert.equal(definite.submission_outcome,'card_input_rejected');
  assert.equal(definite.submission_http_status,400); assert.deepEqual(definite.submission_cause_codes,['2062']);
  assert.equal(uncertain.state,'processing'); assert.equal(uncertain.submission_outcome,'transport_error');
  assert.equal(uncertain.submission_http_status,null); assert.equal(uncertain.submission_provider_error,'transport_error');
  const watcher = (await db.query(`select user_id from actv_payments.staff where role='manager' limit 1`)).rows[0];
  assert(watcher);
  const managerDiagnostics=(await db.query('select public.actv_admin_mp_reconciliation($1,false,$2) as result',
    [watcher.user_id,reserved.orderId])).rows[0].result;
  assert.equal(managerDiagnostics.find((row: { id:string })=>row.id===mpAttempt).submission_outcome,'transport_error');
  await assert.rejects(db.query('select public.actv_admin_mp_reconciliation($1,false,$2)',[crypto.randomUUID(),reserved.orderId]),/No autorizado/);
  const noteRights=(await db.query(`select has_function_privilege('anon','public.actv_note_mp_submission_outcome(uuid,boolean,text,integer,text,text[])','execute') anon,
    has_function_privilege('authenticated','public.actv_note_mp_submission_outcome(uuid,boolean,text,integer,text,text[])','execute') authenticated,
    has_function_privilege('service_role','public.actv_note_mp_submission_outcome(uuid,boolean,text,integer,text,text[])','execute') service`)).rows[0];
  assert.deepEqual(noteRights,{anon:false,authenticated:false,service:true});
  const duplicateNote=(await db.query("select public.actv_note_mp_submission_outcome($1,false,'provider_response_error',400,'bad_request',array['2034']) as updated",[mpAttempt])).rows[0];
  assert.equal(duplicateNote.updated,false);
  await assert.rejects(db.query("select public.actv_note_mp_submission_outcome($1,false,'provider_response_error',400,'unsafe arbitrary text',array[]::text[])",[mpAttempt]),/Diagnostico/);

  await db.query('update actv_payments.mercadopago_attempts set checked_at=null where id=$1', [mpAttempt]);
  const submitted = await checkout(paymentInput);
  assert.equal(mpPosts, 2, 'Lost response must not trigger another payment POST');
  assert.equal((await db.query('select payment_id from actv_payments.mercadopago_attempts where id=$1', [mpAttempt])).rows[0].payment_id, mpPaymentId);
  console.log('[edge-postgres] Lost response recovered original payment ID without another POST');
  assert.deepEqual(submitted.folios, []);
  assert.equal(submitted.mercadoPago.challenge.url, 'https://bank.fixture.invalid/challenge');
  assert(mpAttempt);
  mpCaptured = true;
  const requestId = 'mp-staging-fixture-request';
  const ts = String(Math.floor(Date.now() / 1000));
  const encoder = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey('raw', encoder.encode(mpSigningSecret), { name:'HMAC', hash:'SHA-256' }, false, ['sign']);
  const signature = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey,
    encoder.encode(`id:${mpPaymentId};request-id:${requestId};ts:${ts};`)))).map(byte => byte.toString(16).padStart(2, '0')).join('');
  const notify = (hash: string) => mercadoPagoWebhook(post(`webhook?attempt_id=${mpAttempt}&data.id=${mpPaymentId}&type=payment`,
    { data:{ id:mpPaymentId }, type:'payment' }, { 'x-request-id':requestId, 'x-signature':`ts=${ts},v1=${hash}` }));
  assert.notEqual((await notify('0'.repeat(64))).status, 200);
  const notifyBound = (hash: string) => mercadoPagoWebhook(post(`webhook?data.id=${mpPaymentId}&type=payment`,
    { data:{ id:mpPaymentId }, type:'payment' }, { 'x-request-id':requestId, 'x-signature':`ts=${ts},v1=${hash}` }));
  assert.notEqual((await notifyBound('0'.repeat(64))).status, 200);
  const rights = (await db.query(`select has_function_privilege('anon','public.actv_queue_bound_mp_direct_notice(text,boolean)','execute') anon,
    has_function_privilege('authenticated','public.actv_queue_bound_mp_direct_notice(text,boolean)','execute') authenticated,
    has_function_privilege('service_role','public.actv_queue_bound_mp_direct_notice(text,boolean)','execute') service`)).rows[0];
  assert.deepEqual(rights, { anon:false, authenticated:false, service:true });
  const misrouted = (await db.query("select public.actv_queue_bound_mp_direct_notice($1,true) as queued", [mpPaymentId])).rows[0];
  assert.equal(misrouted.queued, false);
  const unknown = (await db.query("select public.actv_queue_bound_mp_direct_notice('999999999999999999',false) as queued")).rows[0];
  assert.equal(unknown.queued, false);
  assert.deepEqual(await (await notify(signature)).json(), { received:true, queued:true });
  const runWorker = async (allowSkipped = false) => {
    // The preceding financial SQL suite leaves unrelated synthetic attempts in
    // this same disposable database. Keep them out of this worker run.
    await db.query('update actv_payments.mercadopago_attempts set checked_at=now() where order_id<>$1', [reserved.orderId]);
    await db.query("update actv_payments.participant_refund_requests set recovery_after=now()+interval '1 hour' where order_id<>$1 and status in ('requested','pending','requires_action')", [reserved.orderId]);
    const result = await reconcileMercadoPago(post('reconcile', {}, { 'x-actv-mp-reconcile-secret':mpWorkerSecret }));
    const value = await result.json();
    assert(result.ok, JSON.stringify(value));
    if (allowSkipped) assert([0, 1].includes(value.attempted));
    else assert.equal(value.attempted, 1);
    assert.equal(value.failed, 0);
  };
  // Synchronize both handlers at the actual claim RPC. Either may win.
  const gate = Promise.withResolvers<void>();
  let arrivals = 0;
  claimBarrier = async () => {
    if (++arrivals === 2) gate.resolve();
    await gate.promise;
  };
  const timeout = setTimeout(() => gate.reject(new Error('Claims did not overlap')), 5000);
  try {
    const [, browser] = await Promise.all([runWorker(true), checkout({ action:'open_mp', ...credentials })]);
    assert(arrivals >= 2);
    assert(browser.folios.length <= 1);
  } finally {
    clearTimeout(timeout);
    claimBarrier = undefined;
  }
  const issued = await checkout({ action:'open_mp', ...credentials });
  assert.equal(issued.status, 'issued');
  assert.equal(issued.folios.length, 1);
  const status = await checkout({ action:'status', ...credentials });
  assert.equal(status.receipt.captured, 35000);
  assert.equal(status.receipt.items[0].folio, issued.folios[0]);
  assert.equal(status.receipt.items[0].entryAllowed, true);
  assert.equal((await db.query("select last_run_healthy from actv_payments.worker_health where not live_mode and worker='mercadopago_reconciliation'")).rows[0].last_run_healthy, true);
  assert.deepEqual(await (await notifyBound(signature)).json(), { received:true, queued:true });
  await runWorker();
  assert.deepEqual((await checkout({ action:'open_mp', ...credentials })).folios, issued.folios);
  const { count, fee, provider_payments } = (await db.query(`select count(distinct c.order_id)::int as count,
    count(a.payment_id)::int as provider_payments,max(a.fee_observed)::int as fee
    from actv_payments.mercadopago_attempts a join actv_payments.captures c on c.order_id=a.order_id
    where a.order_id=$1`, [reserved.orderId])).rows[0];
  assert.equal(count, 1);
  assert.equal(provider_payments, 1);
  assert.equal(fee, 1500);
  const registrations = await db.query('select folio_asignado from inscripciones where evento_id=$1', [race]);
  assert.deepEqual(registrations.rows, [{ folio_asignado: issued.folios[0] }]);
  console.log('[edge-postgres] Concurrent browser return and reconciliation produced one registration and one capture');
  assert.equal(mpPosts, 2);
  console.log('[edge-postgres] Mercado Pago recovered from a definite rejection and a lost response without resubmitting the uncertain payment');
  const chargebackHash = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey,
    encoder.encode(`id:${mpCase};request-id:${requestId};ts:${ts};`)))).map(byte => byte.toString(16).padStart(2, '0')).join('');
  const chargeback = () => mercadoPagoWebhook(post(`webhook?data.id=${mpCase}`,
    { data:{ id:Number(mpCase), payment_id:Number(mpPaymentId) }, user_id:mpCollector, type:'topic_chargebacks_wh' },
    { 'x-request-id':requestId, 'x-signature':`ts=${ts},v1=${chargebackHash}` }));
  for (let repeat = 0; repeat < 2; repeat++) {
    assert.deepEqual(await (await chargeback()).json(), { received:true, queued:true });
    const worked = await reconcileMercadoPago(post('reconcile', {}, { 'x-actv-mp-reconcile-secret':mpWorkerSecret }));
    assert.equal((await worked.json()).chargebackAttempted, true);
  }
  const afterChargeback = (await db.query(`select o.state,r.folio_asignado,r.actv_eligible
    from actv_payments.orders o join actv_payments.items i on i.order_id=o.id
    join public.inscripciones r on r.actv_order_item_id=i.id where o.id=$1`, [reserved.orderId])).rows;
  assert.deepEqual(afterChargeback, [{ state:'review', folio_asignado:issued.folios[0], actv_eligible:true }]);
  assert.equal((await db.query('select count(*)::int n from actv_payments.mercadopago_chargebacks')).rows[0].n, 1);
  const disputedStatus = await checkout({ action:'status', ...credentials });
  assert.deepEqual(disputedStatus.folios, issued.folios);
  assert.equal(disputedStatus.receipt.items[0].entryAllowed, true);
  // A later dashboard payment notification can omit the custom attempt_id.
  // Only the bound payment is queued, and its verified refund preserves the folio.
  mpRefunded = true;
  for (let repeat = 0; repeat < 2; repeat++) {
    assert.deepEqual(await (await notifyBound(signature)).json(), { received:true, queued:true });
    await runWorker();
  }
  const refund = (await db.query(`select o.mercadopago_refunded::int refunded,r.folio_asignado,r.actv_eligible
    from actv_payments.orders o join actv_payments.items i on i.order_id=o.id
    join public.inscripciones r on r.actv_order_item_id=i.id where o.id=$1`, [reserved.orderId])).rows;
  assert.deepEqual(refund, [{ refunded:35000, folio_asignado:issued.folios[0], actv_eligible:false }]);
  assert.deepEqual((await checkout({ action:'status', ...credentials })).folios, []);
  const remembered=(await db.query('select submission_outcome,submission_provider_error,last_lookup_error from actv_payments.mercadopago_attempts where id=$1',[mpAttempt])).rows[0];
  assert.deepEqual(remembered,{submission_outcome:'transport_error',submission_provider_error:'transport_error',last_lookup_error:null});
  Deno.env.set('ACTV_STRIPE_PUBLISHABLE_KEY','pk_test_local_staging_fixture');
  try {
    await verifySellerRouting(db,checkout,sendEvent);
  } finally {
    Deno.env.delete('ACTV_STRIPE_PUBLISHABLE_KEY');
  }
  for (const name of Object.keys(environment)) Deno.env.delete(name);
  Deno.env.set('ACTV_APP_URL', 'http://localhost:3000');
}

try {
  Deno.env.set('ACTV_STRIPE_PUBLISHABLE_KEY', 'pk_test_local_staging_fixture');
  try {
    await verifyIntegratedPayment();
  } finally {
    Deno.env.delete('ACTV_STRIPE_PUBLISHABLE_KEY');
  }
  await verifyPayoutImport();
  await verifyMercadoPagoPayment();
  await db.query(`insert into eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,
    folio_inicial,cupo_maximo) values($1,'Carrera de prueba Edge',current_date+7,'ACTV','5k','Individual',350,1,1500)`,[eventId]);
  await db.query(`insert into actv_payments.events(event_id,organizer_id,online_enabled,sandbox_fee_per_folio)
    values($1,'00000000-0000-4000-8000-000000000ac7',true,1500)`,[eventId]);
  let next = 0;
  rpcCalls = 0;
  const checkoutMs: number[] = [];
  const webhookMs: number[] = [];
  const started = performance.now();
  await Promise.all(Array.from({length:28},async () => {
    while (next < 1500) {
      const n = ++next;
      const checkoutStarted = performance.now();
      const order = await checkout({ action:'start',eventId,idempotencyKey:crypto.randomUUID(),
        buyerEmail:`fixture${n}@example.invalid`,participants:[{
          nombre:'Participante',apellido:'Sintético',telefono:'8685550100',
          telefono_emergencia:'8685550101',talla_playera:'M',package:1,
        }] });
      checkoutMs.push(performance.now()-checkoutStarted);
      assert.equal(order.status,'pending');
      assert.deepEqual(order.folios,[]);
      const status = { action:'status',orderId:order.orderId,orderToken:order.orderToken };
      assert.deepEqual((await checkout(status)).folios,[]);
      const webhookStarted = performance.now();
      await delivery(order.orderId);
      webhookMs.push(performance.now()-webhookStarted);
      const after = await checkout(status);
      assert.equal(after.status,'issued');
      assert.equal(after.folios.length,1);
      if (n%5===0) {
        assert.equal((await delivery(order.orderId)).duplicate,true);
        assert.deepEqual((await checkout(status)).folios,after.folios);
      }
    }
  }));
  const summary = (await db.query(`select count(*) as registrations,count(distinct r.folio_asignado) as unique_folios,
    count(*) filter (where c.order_id is null or c.amount<>o.amount) as unfunded
    from inscripciones r left join actv_payments.items i on i.id=r.actv_order_item_id
    left join actv_payments.orders o on o.id=i.order_id left join actv_payments.captures c on c.order_id=i.order_id
    where r.evento_id=$1`,[eventId])).rows[0];
  // Regressions to separate receipt/race/claim reads must not pass unnoticed.
  assert(rpcCalls <= 14100, 'unexpected database calls in the hosted Stripe flow');
  assert.deepEqual(summary,{ registrations:'1500',unique_folios:'1500',unfunded:'0' });
  const p95 = (values: number[]) => Number(values.sort((a,b)=>a-b)[1424].toFixed(2));
  console.log(JSON.stringify({ profile:'Local Edge handlers + PostgreSQL with Stripe HTTP fixture',
    rpcCalls, buyers:1500,parallelBuyers:28,duplicateSignedDeliveries:300,...summary,
    p95CheckoutHandlerMs:p95(checkoutMs),p95WebhookHandlerMs:p95(webhookMs),
    loadSeconds:Number(((performance.now()-started)/1000).toFixed(2)) },null,2));
} finally {
  globalThis.fetch = originalFetch;
  await db.end();
}
