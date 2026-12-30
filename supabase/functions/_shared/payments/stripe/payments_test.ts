import { checkoutHandler } from '../../../actv-checkout/index.ts';
import { terminalHandler } from '../../../actv-stripe-terminal/index.ts';
import { signedEvent, webhookHandler } from '../../../actv-stripe-webhook/index.ts';
import { captureProof, Stripe } from './stripe.ts';

const orderId = '01111111-1111-4111-8111-111111111111';
const orderToken = '02222222-2222-4222-8222-222222222222';
const requestId = '03333333-3333-4333-8333-333333333333';
const account = 'acct_demo456';
const sessionId = 'cs_test_demo456';
const webhookSecret = 'whsec_isolated_unit_test_value';

const order = {
  provider: 'stripe',
  order_id: orderId,
  status_token: orderToken,
  state: 'pending',
  channel: 'online',
  amount: 1000,
  application_fee_amount: 0,
  buyer_email: 'runner@example.test',
  currency: 'mxn',
  account_id: account,
  live_mode: false,
  reader_id: null,
  created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 45 * 60_000).toISOString(),
  items: [{ name: 'Individual', amount: 1000 }],
  provider_session_id: sessionId,
  provider_payment_id: null,
};

const metadata = { actv_order_id: orderId, actv_channel: 'online' };
const paid = {
  id: 'pi_test000',
  status: 'succeeded',
  metadata,
  livemode: false,
  amount: 1000,
  amount_received: 1000,
  currency: 'mxn',
  latest_charge: {
    id: 'ch_test000',
    captured: true,
    paid: true,
    livemode: false,
    currency: 'mxn',
    amount_captured: 1000,
    payment_intent: 'pi_test000',
    payment_method_details: { type: 'card' },
    amount_refunded: 0,
    disputed: false,
  },
} as unknown as Stripe.PaymentIntent;

const session = {
  id: sessionId,
  mode: 'payment',
  status: 'complete',
  payment_status: 'paid',
  livemode: false,
  amount_total: 1000,
  currency: 'mxn',
  client_reference_id: orderId,
  metadata,
  payment_intent: paid,
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function request(url: string, data: Record<string, unknown>): Request {
  return new Request(url, { method: 'POST', body: JSON.stringify(data) });
}

const stripeClient = new Stripe('sk_test_unit_only', { httpClient: Stripe.createFetchHttpClient() });

async function webhookEvent(
  data: Record<string, unknown>,
  changes: Record<string, unknown> = {},
): Promise<Request> {
  const raw = JSON.stringify({
    id: 'evt_test000',
    type: 'checkout.session.completed',
    livemode: false,
    account,
    data: { object: data },
    ...changes,
  });
  const signature = await stripeClient.webhooks.generateTestHeaderStringAsync({
    payload: raw,
    secret: webhookSecret,
  });
  return new Request('http://localhost/webhook', {
    method: 'POST',
    body: raw,
    headers: { 'stripe-signature': signature },
  });
}

async function persistedNotice(request: Request) {
  const args = await request.json();
  return {
    event_type: args.p_type, account_id: args.p_account_id, live_mode: args.p_live_mode,
    order_id: args.p_order_id, object_id: args.p_object_id, event_id: args.p_event_id, lease: 'lease-fixture',
  };
}

async function withMockFetch(fetcher: typeof fetch, run: () => Promise<void>): Promise<void> {
  const values = {
    ACTV_STRIPE_MODE: 'test',
    ACTV_STRIPE_SECRET_KEY: 'sk_test_unit_only',
    ACTV_STRIPE_WEBHOOK_SECRET: webhookSecret,
    SUPABASE_URL: 'https://unit-test.invalid',
    SUPABASE_SECRET_KEYS: '{"default":"unit-test-placeholder"}',
    ACTV_APP_URL: 'http://localhost:3000',
  };
  const saved = new Map(Object.keys(values).map((name) => [name, Deno.env.get(name)]));
  const originalFetch = globalThis.fetch;
  try {
    for (const [name, value] of Object.entries(values)) Deno.env.set(name, value);
    // These provider-contract cases assume an open, already-authorized gate.
    // sales_gate_test separately proves a denied authorization never calls Stripe.
    globalThis.fetch = (input, init) => {
      if (new URL(new Request(input, init).url).pathname.endsWith('actv_authorize_provider_attempt')) {
        return Promise.resolve(Response.json(true));
      }
      return fetcher(input, init);
    };
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of saved) {
      if (value == null) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

Deno.test('capture proof requires a successful captured charge in the same mode for the channel', () => {
  assert(captureProof(paid, 'online', false)?.chargeId === 'ch_test000', 'captured online payment');
  assert(
    captureProof({ ...paid, status: 'requires_capture' }, 'online', false) === null,
    'authorization cannot issue',
  );
  assert(captureProof(paid, 'terminal', false) === null, 'channel mismatch cannot issue');
  for (
    const intent of [{ ...paid, amount_received: 999 }, { ...paid, livemode: true }, {
      ...paid,
      latest_charge: { ...(paid.latest_charge as Stripe.Charge), captured: false },
    }]
  ) {
    let rejected = false;
    try {
      captureProof(intent, 'online', false);
    } catch {
      rejected = true;
    }
    assert(rejected, 'incorrect amount, mode, and explicit uncaptured charge reject');
  }
});

Deno.test('integrated payment recovers its reservation, binds before releasing the secret, and issues from the same intent', async () => {
  const publicKeyEnv = 'ACTV_STRIPE_PUBLISHABLE_KEY';
  const previousKey = Deno.env.get(publicKeyEnv);
  Deno.env.set(publicKeyEnv, 'pk_test_fixture');
  let elementsOrder = { ...order, stripe_elements: true, provider_session_id: null as string | null,
    provider_payment_id: null as string | null, application_fee_amount: 100 };
  const intent = { ...paid, application_fee_amount: 100, metadata: { ...metadata, actv_flow: 'elements' },
    client_secret: 'pi_test000_secret_fixture' };
  const writes: string[] = [];
  let firstAttachment = true;
  let attachmentPending = 0;
  let captured = false;
  let authenticationFailed = false;
  let confirmations = 0;
  try {
    let stored: Record<string, unknown> | null = null;
    await withMockFetch(async (input, init) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      const name = url.pathname.split('/').at(-1);
      if (url.hostname === 'api.stripe.com') {
        assert(req.headers.get('stripe-account') === account, 'all provider work uses organizer account');
        if (req.method === 'POST') {
          assert(name === 'payment_intents', 'no session is created');
          const form = new URLSearchParams(await req.text());
          assert(req.headers.get('idempotency-key') === `actv-elements-${orderId}`, 'same provider key');
          assert(form.get('amount') === '1000' && form.get('application_fee_amount') === '100', 'server amounts');
          writes.push(form.toString());
        } else assert(elementsOrder.provider_payment_id === intent.id, 'read after binding');
        return Response.json(captured ? intent : { ...intent, status: 'requires_payment_method', latest_charge: null,
          last_payment_error: authenticationFailed ? { code: 'payment_intent_authentication_failure' } : null });
      }
      switch (name) {
        case 'actv_reserve_stripe_elements':
          assert(!('amount' in (await req.json()).p_items[0]), 'client amount ignored');
          return Response.json(elementsOrder);
        case 'actv_recover_stripe_elements': {
          const args = await req.json();
          assert(args.p_request_id === requestId && args.p_event_id === orderId && args.p_live_mode === false, 'scoped recovery');
          return Response.json(elementsOrder);
        }
        case 'actv_order_status':
          assert((await req.json()).p_status_token === orderToken, 'private order capability');
          return Response.json(elementsOrder);
        case 'actv_read_order': return Response.json(elementsOrder);
        case 'actv_attach_stripe_elements':
          if (firstAttachment) {
            firstAttachment = false;
            return Response.json({ code: '08006' }, { status: 503 });
          }
          elementsOrder = { ...elementsOrder, provider_payment_id: intent.id };
          return Response.json(elementsOrder);
        case 'actv_claim_stripe_elements_check': return Response.json(true);
        case 'actv_record_stripe_event': {
          stored = await persistedNotice(req);
          return Response.json({ processed: false });
        }
        case 'actv_claim_received_stripe_event': return Response.json(stored);
        case 'actv_finish_stripe_event_retry': {
          const ack = await req.json();
          assert(ack.p_lease === 'lease-fixture', 'only the claimant can acknowledge');
          if (!ack.p_failure_code) return Response.json(true);
          assert(ack.p_failure_code === 'provider_attachment_pending', 'persist a retryable failure');
          attachmentPending++;
          return Response.json(true);
        }
        case 'actv_confirm_stripe': {
          const args = await req.json();
          assert(args.p_session_id === null && args.p_payment_id === intent.id && args.p_charge_id === 'ch_test000',
            'capture uses the exact linked Intent and Charge with no Session');
          confirmations++;
          elementsOrder = { ...elementsOrder, state: 'issued' };
          return Response.json({ ...elementsOrder, registrations: [{ folio_asignado: '001' }] });
        }
        default: throw new Error(`Unexpected path ${url.pathname}`);
      }
    }, async () => {
      const checkout = (action: string, more = {}) => checkoutHandler(request('http://localhost/checkout', {
        action, orderId, orderToken, eventId: orderId, idempotencyKey: requestId, ...more,
      }));
      const reserved = await checkout('reserve_elements', {
        buyerEmail: 'runner@example.test', participants: [{ nombre: 'Runner', apellido: 'Test', telefono: '123456',
          telefono_emergencia: '123456', talla_playera: 'M', package: 1, amount: 1 }],
      });
      assert(reserved.ok && (await reserved.json()).orderToken === orderToken && writes.length === 0, 'reserve before Stripe');
      const recovered = await checkout('recover_elements');
      assert(recovered.ok && (await recovered.json()).orderId === orderId, 'same order after losing the response');
      const failed = await checkout('open_elements');
      assert(failed.status === 503 && !(await failed.json()).payment, 'failed attachment cannot release secret');
      const earlyNotice = await webhookEvent(intent, { type: 'payment_intent.succeeded' });
      assert((await webhookHandler(earlyNotice)).status === 503 && attachmentPending === 1,
        'an event received before attachment remains retryable and cannot issue');
      const opened = await checkout('open_elements');
      const data = await opened.json();
      assert(opened.ok && data.payment?.clientSecret === intent.client_secret && !data.checkoutUrl, 'embedded card form');
      assert(writes.join('|') === `${writes[0]}|${writes[0]}`, 'same provider request repeated');
      const waiting = await (await checkout('status')).json();
      assert(waiting.stripeRetryAllowed === false && waiting.folios.length === 0, 'unused card form is not a failed attempt');
      authenticationFailed = true;
      const retry = await (await checkout('status')).json();
      assert(retry.stripeRetryAllowed === true && retry.folios.length === 0 && !retry.payment,
        'failed authentication can reopen the same form without exposing the secret in status or issuing a folio');
      captured = true;
      const confirmed = await checkout('status');
      const status = await confirmed.json();
      assert(confirmed.ok && status.folios[0] === '001' && !status.payment, 'status can recover without webhook');
      const notice = await webhookEvent(intent, { type: 'payment_intent.succeeded' });
      assert((await webhookHandler(notice)).ok && confirmations === 1, 'late webhook does not reissue');
    });
  } finally {
    if (previousKey === undefined) Deno.env.delete(publicKeyEnv);
    else Deno.env.set(publicKeyEnv, previousKey);
  }
});

Deno.test('webhook uses the raw body and rejects changes or stale signatures', async () => {
  const hook = await webhookEvent({ id: sessionId, metadata });
  const raw = await hook.text();
  const signature = hook.headers.get('stripe-signature')!;
  assert(
    (await signedEvent(stripeClient, raw, signature, webhookSecret)).id === 'evt_test000',
    'signed event accepted',
  );
  const old = await stripeClient.webhooks.generateTestHeaderStringAsync({
    payload: raw,
    secret: webhookSecret,
    timestamp: Math.floor(Date.now() / 1000) - 900,
  });
  for (const pair of [[`${raw}\n`, signature], [raw, old]]) {
    let rejected = false;
    try {
      await signedEvent(stripeClient, pair[0], pair[1], webhookSecret);
    } catch {
      rejected = true;
    }
    assert(rejected, 'signature must bind exact bytes and fresh timestamp');
  }
});

Deno.test('public checkout uses DB price, Stripe connected account, idempotency, and attaches before returning URL', async () => {
  let firstBinding = true;
  let linkedSession: string | null = null;
  const calls: string[] = [];
  const providerParameters: string[] = [];
  const openSession = {
    ...session,
    status: 'open',
    payment_status: 'unpaid',
    payment_intent: null,
    url: 'https://checkout.stripe.com/c/pay/test',
  };
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    calls.push(path.split('/').at(-1)!);
    if (path.endsWith('actv_create_order')) {
      const body = await req.json();
      assert(body.p_items[0].package === 1 && !('amount' in body.p_items[0]), 'client price discarded');
      assert(body.p_request_id === requestId, 'client order idempotency');
      return Response.json({ ...order, provider_session_id: linkedSession });
    }
    if (req.url.startsWith('https://api.stripe.com/')) {
      if (req.method === 'GET') {
        assert(linkedSession === sessionId, 'existing Checkout identity was persisted before the response');
        return Response.json(openSession);
      }
      const form = new URLSearchParams(await req.text());
      assert(req.headers.get('stripe-account') === account, 'connected charge');
      assert(req.headers.get('idempotency-key') === `actv-checkout-${orderId}`, 'provider idempotency');
      assert(form.get('line_items[0][price_data][unit_amount]') === '1000', 'authoritative amount');
      assert(form.get('allowed_payment_method_types[0]') === 'card', 'explicit card method');
      assert(form.get('adaptive_pricing[enabled]') === 'false', 'keep Checkout prices in MXN');
      assert(form.get('customer_email') === order.buyer_email, 'use persisted email on every retry');
      const returnUrl = new URL(form.get('success_url')!);
      assert(
        returnUrl.searchParams.get('orden') === orderId && returnUrl.hash === `#token=${orderToken}`,
        'private status token in fragment',
      );
      providerParameters.push(form.toString());
      return Response.json(openSession);
    }
    if (path.endsWith('actv_attach_provider')) {
      assert((await req.json()).p_session_id === sessionId, 'bind exact Stripe session');
      if (firstBinding) {
        firstBinding = false;
        return Response.json({ code: '08006' }, { status: 503 });
      }
      linkedSession = sessionId;
      return Response.json(order);
    }
    throw new Error(`Unexpected path ${path}`);
  }, async () => {
    const start = (email: string) =>
      checkoutHandler(
        request('http://localhost/checkout', {
          action: 'start',
          eventId: orderId,
          buyerEmail: email,
          idempotencyKey: requestId,
          participants: [{
            nombre: 'Runner',
            apellido: 'Test',
            telefono: '123456',
            telefono_emergencia: '123456',
            talla_playera: 'M',
            package: 1,
            amount: 1,
          }],
        }),
      );
    const first = await start('RUNNER@example.test');
    const failure = await first.json();
    assert(
      first.status === 503 && !failure.checkoutUrl && !failure.orderToken,
      'no links or tokens before binding',
    );
    const response = await start('runner@example.test');
    const data = await response.json();
    assert(response.ok && data.checkoutUrl && data.folios.length === 0, 'no folio from Checkout creation');
    assert(
      providerParameters.length === 2 && providerParameters[0] === providerParameters[1],
      'exact Stripe request retried',
    );
    assert(
      calls.join(',') ===
        'actv_create_order,sessions,actv_attach_provider,actv_create_order,sessions,actv_attach_provider,' +
          sessionId,
      'same Checkout attached and retrieved before output',
    );
  });
});

Deno.test('public checkout distinguishes safe reservation reset from ambiguous conflicts', async () => {
  let reservationError: { code: string; message: string } | null = null;
  const cases = [
    [{ code: 'P0001', message: 'Cupo agotado' }, 'checkout_reservation_changed'],
    [{ code: '23514', message: 'Las ventas de esta carrera están pausadas' }, 'checkout_reservation_changed'],
    [{ code: 'P0001', message: 'La solicitud ya pertenece a otro pedido' }, 'order_conflict_or_unavailable'],
    [{ code: '23514', message: 'La solicitud ya tiene otro proveedor de pago' }, 'order_conflict_or_unavailable'],
    [null, 'payment_channel_unavailable'],
  ] as const;
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    assert(path.endsWith('actv_create_order'), 'the failed reservation never reaches a payment provider');
    assert((await req.json()).p_request_id === requestId, 'the reservation forwards the original key');
    if (reservationError) return Response.json(reservationError, { status: 409 });
    return Response.json({ ...order, account_id: null });
  }, async () => {
    for (const [failure, expected] of cases) {
      reservationError = failure;
      const response = await checkoutHandler(request('http://localhost/checkout', {
        action: 'start', eventId: orderId, idempotencyKey: requestId, buyerEmail: 'runner@example.test',
        participants: [{ nombre: 'Runner', apellido: 'Test', telefono: '8685550101', telefono_emergencia: '8685550102', talla_playera: 'M', package: 1 }],
      }));
      const data = await response.json();
      assert(response.status === 409 && data.error === expected && !data.orderToken, 'retry behavior depends on the exact failure and exposes no order data');
    }
  });
});

Deno.test('guest race and group folio details require the original private order token', async () => {
  const calls: string[] = [];
  const firstId = '84444444-4444-4444-8444-444444444444';
  const secondId = '85555555-5555-4555-8555-555555555555';
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const operation = url.pathname.split('/').at(-1)!;
    calls.push(operation);
    if (operation === 'actv_order_status') {
      const args = await req.json();
      if (args.p_status_token !== orderToken) return Response.json({ code: '42501' }, { status: 403 });
      return Response.json({ ...order, event_id: requestId, state: 'issued', registrations: [
        { id: firstId, folio_asignado: 'F-01', paquete_comprado: 'General' },
        { id: secondId, folio_asignado: 'F-02', paquete_comprado: 'Plus' },
      ] });
    }
    if (operation === 'actv_guest_race_info') {
      assert((await req.json()).p_event_id === requestId, 'the authorized order determines the event');
      return Response.json({ name: 'Carrera local', phase: 'postponed', public_message: 'Consulta la nueva fecha.' });
    }
    if (operation === 'actv_guest_order_participants') {
      const args = await req.json();
      assert(args.p_order_id === orderId && args.p_status_token === orderToken, 'scope accepted names to the same private order');
      return Response.json([
        { folio: 'F-02', name: 'Ana Torres', package_name: 'Accepted Plus' },
        { folio: 'F-OTHER', name: 'Out of scope', package_name: 'General' },
      ]);
    }
    throw new Error(`Unexpected operation ${operation}`);
  }, async () => {
    const status = (token: string) => checkoutHandler(request('http://localhost/checkout', {
      action: 'status', orderId, orderToken: token,
    }));
    const rejected = await status(requestId);
    assert(rejected.status === 403 && calls.join(',') === 'actv_order_status', 'never query group data before authorization');
    const response = await status(orderToken);
    const data = await response.json();
    assert(response.ok && data.race.phase === 'postponed', 'authorized guest sees the event change');
    assert(data.participants.length === 2 && data.participants[0].folio === 'F-01' && data.participants[0].name === '' &&
      data.participants[0].packageName === 'General' && data.participants[1].folio === 'F-02' &&
      data.participants[1].name === 'Ana Torres' && data.participants[1].packageName === 'Accepted Plus',
      'use only accepted names and their packages, paired to folios already authorized for the order');
    assert(!data.registrations && !data.orderToken, 'do not return storage identities or echo the status token');
  });
});

Deno.test('public race details fail closed across payment modes and allow read-only same-mode notices', async () => {
  const catalog = {
    event_id: requestId, slug: 'carrera-local', name: 'Carrera local', date: '2027-01-17', description: null,
    available: 9, currency: 'mxn', packages: [{ package: 1, name: 'General', amount: 18000 }],
  };
  const information = {
    slug: catalog.slug, name: catalog.name, date: catalog.date,
    phase: 'scheduled', sales_paused: false, public_message: '',
  };
  const cases = [
    { mode: false, information, status: 200, options: 1 },
    { mode: true, information: null, status: 404, options: 0 },
    { mode: true, information, status: 404, options: 0 },
    { mode: undefined, information, status: 503, options: 0 },
    { mode: false, information: null, unavailable: true, status: 503, options: 0 },
    { mode: false, information: { ...information, phase: 'cancelled', sales_paused: true }, status: 200, options: 0 },
    { mode: null, information: { ...information, phase: 'postponed', sales_paused: true }, status: 200, options: 0 },
  ];
  let current = cases[0];
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const endpoint = new URL(req.url).pathname.split('/').at(-1);
    if (endpoint === 'actv_catalog') return Response.json(current.mode === null ? null : { ...catalog, live_mode: current.mode });
    if (endpoint === 'actv_catalog_batch') return Response.json([
      { catalog: { ...catalog, live_mode: false }, information },
      { catalog: { ...catalog, live_mode: true }, information },
    ]);
    if (endpoint === 'actv_public_race_info') {
      assert((await req.json()).p_live_mode === false, 'metadata query uses this checkout environment');
      return current.unavailable ? Response.json({ code: '08006' }, { status: 503 }) : Response.json(current.information);
    }
    throw new Error(`Unexpected operation ${endpoint}`);
  }, async () => {
    const batch = await checkoutHandler(request('http://localhost/checkout', { action: 'events', slugs: [catalog.slug, 'hidden'] }));
    const { events } = await batch.json();
    assert(events[0].id === catalog.event_id && events[0].options.length === 1 && !events[0].registrationPolicy,
      'the calendar receives the minimum fields needed to check a purchase link');
    assert(events[1].closed && !events[1].id, 'a different mode must not expose a race through batch reads');
    for (const scenario of cases) {
      current = scenario;
      const response = await checkoutHandler(request('http://localhost/checkout', { action: 'event', slug: catalog.slug }));
      const data = await response.json();
      assert(response.status === scenario.status && (data.event?.options.length ?? 0) === scenario.options,
        'same-mode, visible events can show options; unavailable or hidden requests cannot');
      if (scenario.status >= 400) assert(!data.event, 'hidden races disclose no event information');
      if (scenario.status === 200 && scenario.options === 0) {
        assert(data.event.phase === scenario.information?.phase && data.event.paymentProviders.length === 0,
          'preserve the public notice while disabling checkout');
      }
    }
  });
});

Deno.test('signed event only issues from exact bound session and can replay safely', async () => {
  let processed = false;
  let confirmed = 0;
  let validBinding = true;
  let otherClaim = true;
  let stored: Record<string, unknown> | null = null;
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    if (path.endsWith('actv_record_stripe_event')) {
      stored = await persistedNotice(req);
      return Response.json({ processed });
    }
    if (path.endsWith('actv_claim_received_stripe_event')) return Response.json(otherClaim ? null : stored);
    if (req.url.startsWith('https://api.stripe.com/')) {
      assert(req.headers.get('stripe-account') === account, 'fetch provider event object in account scope');
      return Response.json(session);
    }
    if (path.endsWith('actv_read_order')) {
      return Response.json({ ...order, provider_session_id: validBinding ? sessionId : 'cs_other' });
    }
    if (path.endsWith('actv_confirm_stripe')) {
      const args = await req.json();
      assert(
        args.p_charge_id === 'ch_test000' && args.p_payment_id === 'pi_test000' &&
          args.p_session_id === sessionId,
        'capture evidence persistence',
      );
      confirmed++;
      return Response.json({ ...order, state: 'issued' });
    }
    if (path.endsWith('actv_finish_stripe_event_retry')) {
      const result = await req.json();
      assert(result.p_lease === 'lease-fixture', 'synchronous delivery must finish its own claim');
      processed = !result.p_failure_code;
      return Response.json(true);
    }
    throw new Error(`Unexpected path ${path}`);
  }, async () => {
    const inFlight = await webhookHandler(await webhookEvent({ id: sessionId, metadata }));
    assert(inFlight.ok && Number(confirmed) === 0 && !processed, 'a held event cannot issue or acknowledge');
    otherClaim = false;
    const validEvent = await webhookHandler(await webhookEvent({ id: sessionId, metadata }));
    assert(validEvent.ok, 'initial webhook confirmed');
    const replay = await webhookHandler(await webhookEvent({ id: sessionId, metadata }));
    assert(
      (await replay.json()).duplicate && confirmed === 1,
      'processed event replay performs no confirmation',
    );
    processed = false;
    validBinding = false;
    const unbound = await webhookHandler(await webhookEvent({ id: sessionId, metadata }));
    assert(
      unbound.ok && confirmed === 1,
      'other session with matching user-controlled metadata cannot issue',
    );
    const wrongMode = await webhookHandler(
      await webhookEvent({ id: sessionId, metadata }, { livemode: true }),
    );
    assert((await wrongMode.json()).ignored, 'different-mode events never applied');
  });
});

Deno.test('a preexisting full refund is recorded before capture confirmation', async () => {
  const writes: string[] = [];
  let stored: Record<string, unknown> | null = null;
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    if (path.endsWith('actv_record_stripe_event')) {
      stored = await persistedNotice(req);
      return Response.json({ processed: false });
    }
    if (path.endsWith('actv_claim_received_stripe_event')) return Response.json(stored);
    if (path.endsWith(sessionId)) {
      return Response.json({
        ...session,
        payment_intent: {
          ...paid,
          latest_charge: { ...paid.latest_charge as Stripe.Charge, refunded: true, amount_refunded: 1000 },
        },
      });
    }
    if (path.endsWith('/refunds')) {
      return Response.json({
        object: 'list',
        has_more: false,
        data: [
          { id: 're_note000', payment_intent: paid.id, currency: 'mxn', amount: 1000, status: 'succeeded' },
        ],
      });
    }
    if (path.endsWith('actv_read_order')) return Response.json(order);
    if (path.endsWith('actv_record_adjustment')) {
      writes.push('refund');
      assert((await req.json()).p_reference === 're_note000', 'refund provider identity');
      return Response.json(null);
    }
    if (path.endsWith('actv_confirm_stripe')) {
      writes.push('capture');
      return Response.json({ ...order, state: 'voided' });
    }
    if (path.endsWith('actv_finish_stripe_event_retry')) return Response.json(true);
    throw new Error(`Unexpected path ${path}`);
  }, async () => {
    const response = await webhookHandler(await webhookEvent({ id: sessionId, metadata }));
    assert(response.ok && writes.join(',') === 'refund,capture', 'SQL sees refund before eligibility check');
  });
});

Deno.test('hosted webhook acknowledges the persisted event before retrieving Stripe', async () => {
  const scope = globalThis as typeof globalThis & {
    EdgeRuntime?: { waitUntil: (work: Promise<void>) => void };
  };
  const previous = scope.EdgeRuntime;
  let task: Promise<void> | undefined;
  let recorded = false;
  let finalized = false;
  let allowStripe!: () => void;
  const stripeReady = new Promise<void>((resolve) => {
    allowStripe = resolve;
  });
  scope.EdgeRuntime = {
    waitUntil: (work) => {
      task = work;
    },
  };

  try {
    await withMockFetch(async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (path.endsWith('actv_record_stripe_event')) {
        recorded = true;
        return Response.json({ processed: false });
      }
      if (path.endsWith('actv_claim_received_stripe_event')) {
        assert(recorded, 'event persisted before claim');
        const key = await request.json();
        return Response.json({
          account_id: key.p_account_id,
          live_mode: key.p_live_mode,
          event_id: key.p_event_id,
          object_id: sessionId,
          order_id: orderId,
          event_type: 'checkout.session.completed',
          lease: '11111111-1111-4111-8111-111111111111',
        });
      }
      if (path.endsWith(sessionId)) {
        await stripeReady;
        return Response.json(session);
      }
      if (path.endsWith('actv_read_order')) return Response.json(order);
      if (path.endsWith('actv_confirm_stripe')) return Response.json({ ...order, state: 'issued' });
      if (path.endsWith('actv_finish_stripe_event_retry')) {
        const result = await request.json();
        assert(result.p_lease === '11111111-1111-4111-8111-111111111111', 'finishes own lease');
        assert(result.p_failure_code === null, 'valid background event completes');
        finalized = true;
        return Response.json(true);
      }
      throw new Error(`Unexpected path ${path}`);
    }, async () => {
      try {
        const response = await webhookHandler(await webhookEvent({ id: sessionId, metadata }));
        assert(
          response.ok && (await response.json()).queued && !!task && recorded && !finalized,
          'responds after saving',
        );
      } finally {
        allowStripe();
        await task;
      }
      assert(finalized, 'persistent event is marked complete after processing');
    });
  } finally {
    if (previous) scope.EdgeRuntime = previous;
    else delete scope.EdgeRuntime;
  }
});

Deno.test('recovery binds only the original Checkout or Terminal object under the ACTV Stripe key', async () => {
  const terminalIntent = {
    ...paid,
    metadata: { ...metadata, actv_channel: 'terminal' },
    latest_charge: {
      ...paid.latest_charge as Stripe.Charge,
      payment_method_details: { type: 'card_present' },
    },
  };
  for (const ageMinutes of [0, 20, 90, 25 * 60]) for (const channel of ['online', 'terminal']) {
    const online = channel === 'online';
    const fixture = online ? session : terminalIntent;
    const providerId = fixture.id;
    const original = { ...order, channel, provider_session_id: null,
      created_at: new Date(Date.now() - ageMinutes * 60_000).toISOString(),
      expires_at: new Date(Date.now() + ((online ? 45 : 15) - ageMinutes) * 60_000).toISOString(),
    };
    let canonical = false;
    let bound = false;
    let processed = false;
    let confirmed = 0;
    let creationRequests = 0;
    let stored: Record<string, unknown> | null = null;
    await withMockFetch(async (input, init) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      if (path.endsWith('actv_record_stripe_event')) {
        stored = await persistedNotice(req);
        return Response.json({ processed });
      }
      if (path.endsWith('actv_claim_received_stripe_event')) return Response.json(stored);
      if (path.endsWith('actv_read_order')) {
        return Response.json({
          ...original,
          provider_session_id: bound && online ? providerId : null,
          provider_payment_id: bound && !online ? providerId : null,
        });
      }
      if (path.endsWith('actv_attach_provider')) {
        assert(canonical && !bound, 'unbound or noncanonical object must never be attached');
        const args = await req.json();
        assert(args.p_payment_id === paid.id, 'bind the exact Stripe intent');
        assert(
          args.p_session_id === (online ? sessionId : null),
          'bind the exact Checkout session for online',
        );
        bound = true;
        return Response.json(original);
      }
      if (path.endsWith('actv_confirm_stripe')) {
        assert(bound, 'binding must precede issuing');
        confirmed++;
        return Response.json({ ...original, state: 'issued' });
      }
      if (path.endsWith('actv_finish_stripe_event_retry')) {
        const result = await req.json();
        assert(result.p_lease === 'lease-fixture', 'synchronous delivery must finish its own claim');
        processed = !result.p_failure_code;
        return Response.json(true);
      }
      assert(req.headers.get('stripe-account') === account, 'provider ownership checked');
      if (req.method === 'GET' && path.endsWith(providerId)) return Response.json(fixture);
      if (req.method === 'POST' && path.endsWith(online ? '/checkout/sessions' : '/payment_intents')) {
        const operation = online ? 'checkout' : 'terminal-intent';
        assert(
          req.headers.get('idempotency-key') === 'actv-' + operation + '-' + orderId,
          'original provider key reused',
        );
        creationRequests++;
        return Response.json({ ...fixture, id: canonical ? providerId : (online ? 'cs_other' : 'pi_other') });
      }
      throw new Error('Unexpected path ' + path);
    }, async () => {
      const notice = () =>
        webhookEvent({ id: providerId, metadata: fixture.metadata }, {
          type: online ? 'checkout.session.completed' : 'payment_intent.succeeded',
        });
      assert(
        (await webhookHandler(await notice())).status === 503 && !bound && confirmed === 0,
        'mismatched idempotent response cannot issue or be acknowledged as processed',
      );
      if (ageMinutes >= 23 * 60) {
        assert(creationRequests === 0, 'expired idempotency window must not POST a new provider object');
        return;
      }
      canonical = true;
      assert(
        (await webhookHandler(await notice())).ok,
        'canonical session or card-present intent can be recovered',
      );
      assert(bound && Number(confirmed) === 1, 'one folio issued after exact binding');
      const replay = await webhookHandler(await notice());
      assert(
        (await replay.json()).duplicate && Number(confirmed) === 1 && creationRequests === 2,
        'a repeated notice cannot create another object or folio',
      );
    });
  }
});

Deno.test('terminal completion uses the staff token, configured reader and authoritative Stripe intent', async () => {
  const terminalOrder = {
    ...order,
    channel: 'terminal',
    provider_session_id: null,
    provider_payment_id: paid.id,
    reader_id: 'tmr_reader123',
  };
  let active = true;
  const providerPaths: string[] = [];
  await withMockFetch(async (input, init) => {
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    if (path.endsWith('/auth/v1/user')) return Response.json({ id: 'operator-1' });
    if (path.endsWith('actv_order_status')) {
      assert((await req.json()).p_operator === 'operator-1', 'staff id from bearer validation');
      return Response.json(terminalOrder);
    }
    if (path.endsWith('actv_read_order')) return Response.json(terminalOrder);
    if (path.endsWith(paid.id)) {
      providerPaths.push(path);
      return Response.json({
        ...paid,
        status: 'requires_payment_method',
        metadata: { ...metadata, actv_channel: 'terminal' },
        latest_charge: null,
      });
    }
    if (path.endsWith(terminalOrder.reader_id)) {
      providerPaths.push(path);
      return Response.json({
        id: terminalOrder.reader_id,
        action: {
          status: active ? 'in_progress' : 'failed',
          process_payment_intent: { payment_intent: active ? paid.id : 'pi_other' },
        },
      });
    }
    throw new Error(`Unexpected path ${path}`);
  }, async () => {
    const terminal = (action: string) =>
      new Request('http://localhost/terminal', {
        method: 'POST',
        headers: { authorization: 'Bearer fixture-token' },
        body: JSON.stringify({ action, orderId, readerId: 'tmr_untrusted' }),
      });
    const status = await (await terminalHandler(terminal('status'))).json();
    assert(
      status.status === 'pending' && status.readerStatus === 'in_progress' && status.folios.length === 0,
      'an active card reader with no capture cannot issue',
    );
    const cancel = await (await terminalHandler(terminal('cancel'))).json();
    assert(
      cancel.status === 'pending' && !providerPaths.some((path) => path.endsWith('/cancel')),
      'cancel does not reset or charge a busy reader',
    );
    active = false;
    const other = await (await terminalHandler(terminal('status'))).json();
    assert(other.readerStatus === null, 'another intent reader action is not returned');
  });
});
