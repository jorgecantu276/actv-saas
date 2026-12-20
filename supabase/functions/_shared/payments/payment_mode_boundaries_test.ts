import assert from 'node:assert/strict';
import { handleStripeElements } from './stripe/stripe-elements-actions.ts';
import { handleMercadoPagoDirect } from './mercado-pago/mercado-pago-actions.ts';

Deno.test('provider-specific open and cancel reject a status token from another mode before side effects', async () => {
  const environment = { ACTV_STRIPE_MODE: 'test', SUPABASE_URL: 'https://fixture.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service' };
  const saved = new Map(Object.keys(environment).map(name => [name, Deno.env.get(name)]));
  const nativeFetch = globalThis.fetch;
  const orderId = crypto.randomUUID();
  const orderToken = crypto.randomUUID();
  let reads = 0;
  let state = 'pending';
  try {
    for (const [name, value] of Object.entries(environment)) Deno.env.set(name, value);
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      assert(['/rest/v1/rpc/actv_order_status', '/rest/v1/rpc/actv_mp_direct_status'].includes(path));
      const body = await req.json();
      assert.equal(body.p_order_id, orderId);
      assert.equal(body.p_status_token, orderToken);
      reads++;
      return Response.json({ order_id: orderId, status_token: orderToken, live_mode: true,
        state, channel: 'online', stripe_elements: path.endsWith('actv_order_status'),
        mercadopago_direct: path.endsWith('actv_mp_direct_status') });
    };
    const impossibleStatus = () => Promise.reject(new Error('Foreign-mode order reached the status renderer'));
    for (const orderState of ['pending', 'issued']) {
      state = orderState;
      for (const action of ['open_elements', 'cancel_elements']) {
        await assert.rejects(handleStripeElements({ action, orderId, orderToken }, impossibleStatus), /record_not_found/);
      }
      for (const action of ['open_mp', 'submit_mp', 'cancel_mp']) {
        await assert.rejects(handleMercadoPagoDirect({ action, orderId, orderToken }, impossibleStatus), /record_not_found/);
      }
    }
    assert.equal(reads, 10);
    Deno.env.set('ACTV_STRIPE_MODE', 'live');
    for (const action of ['open_mp', 'cancel_mp', 'reserve_mp', 'recover_mp', 'submit_mp']) {
      await assert.rejects(handleMercadoPagoDirect({ action, orderId, orderToken }, impossibleStatus), /mercadopago_not_available/);
    }
    assert.equal(reads, 10);
  } finally {
    globalThis.fetch = nativeFetch;
    for (const [name, value] of saved) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
