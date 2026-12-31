import assert from 'node:assert/strict';
import { onlineStatus } from './online-status.ts';
import { type Order, requireOnlineProvider } from './orders.ts';
import { resumeMercadoPago } from '../payments/mercado-pago/mercado-pago-actions.ts';

const sample: Order = {
  provider: 'mercadopago', mercadopago_direct: true, order_id: crypto.randomUUID(),
  status_token: crypto.randomUUID(), event_id: crypto.randomUUID(), state: 'pending', channel: 'online',
  buyer_email: 'test@example.invalid', live_mode: false, currency: 'mxn', amount: 10000,
  account_id: null, application_fee_amount: 0, items: [], reader_id: null,
  provider_payment_id: null, provider_session_id: null, expires_at: '2099-01-01T00:00:00Z',
};

async function fixture(run: (requests: string[]) => Promise<void>) {
  const env = { ACTV_STRIPE_MODE: 'test', SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture' };
  const before = new Map(Object.keys(env).map(key => [key, Deno.env.get(key)]));
  const original = globalThis.fetch;
  try {
    for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
    const requests: string[] = [];
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const name = new URL(request.url).pathname.split('/').pop()!;
      requests.push(name);
      if (name === 'actv_guest_race_info') {
        // A group lookup must be in flight before this request completes.
        await new Promise(resolve => setTimeout(resolve, 15));
        return Response.json({ name: 'Race', overlap: requests.length });
      }
      assert.equal((await request.json()).p_status_token, sample.status_token);
      if (name === 'actv_guest_order_participants') return Response.json([
        { folio: '002', name: 'Second' }, { folio: '001', name: 'First' },
      ]);
      if (name === 'actv_guest_payment_receipt') return Response.json({ paid: true });
      if (name === 'actv_mp_direct_status') return Response.json(sample);
      throw new Error('Unexpected request');
    };
    await run(requests);
  } finally {
    globalThis.fetch = original;
    for (const [k, v] of before) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

Deno.test('order recovery rejects ambiguous providers, incorrect gateway and wrong mode', async () => {
  await fixture(async requests => {
    assert.equal(requireOnlineProvider(sample), 'mercadopago');
    assert.throws(() => requireOnlineProvider(sample, 'stripe'), /record_not_found/);
    for (const changes of [{ stripe_elements: true }, { live_mode: true }, { provider: 'cash' },
      { provider: 'stripe' }, { provider: undefined }, { channel: 'terminal' }]) {
      assert.throws(() => requireOnlineProvider({ ...sample, ...changes } as Order), /record_not_found/);
    }
    assert.equal(requests.length, 0);
  });
});

Deno.test('bound MP resume uses a single order projection and never starts another payment', async () => {
  await fixture(async requests => {
    const result = await resumeMercadoPago(sample, { action: 'resume', paymentId: '123456' });
    assert.equal(result.resumeInApp, true);
    assert.deepEqual(requests, ['actv_guest_race_info']);
    assert.equal('status_token' in result, false);
    const old = await resumeMercadoPago({ ...sample, mercadopago_direct: undefined }, { action: 'status' });
    assert.equal(old.resumeInApp, true);
    assert.deepEqual(requests.slice(1), ['actv_mp_direct_status', 'actv_guest_race_info']);
  });
});

Deno.test('group status reads three independent projections concurrently and preserves folio order', async () => {
  await fixture(async requests => {
    const registrations = ['001','002'].map(folio_asignado => ({
      folio_asignado, id: crypto.randomUUID(), created_at: '', monto_pagado: 50, paquete_comprado: 'Test',
    }));
    const status = await onlineStatus({ ...sample, state: 'issued', registrations }, undefined, true);
    assert('race' in status && 'participants' in status);
    assert.equal(requests.length, 3);
    assert.equal((status.race as unknown as { overlap: number }).overlap, 3);
    assert.deepEqual(status.participants?.map(x => x.name), ['First','Second']);
    assert.equal('registrations' in status, false);
    assert.equal(JSON.stringify(status).includes(sample.status_token), false);
    assert.equal(JSON.stringify(status).includes(sample.buyer_email!), false);
  });
});
