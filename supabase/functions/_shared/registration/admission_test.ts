import { checkoutHandler } from '../../actv-checkout/index.ts';
import assert from 'node:assert/strict';

Deno.test('hosted checkout rejects missing or misbound admission before accessing the payment database', async () => {
  const values = { ACTV_STRIPE_MODE: 'test', ACTV_APP_URL: 'https://staging.actv.mx',
    SUPABASE_URL: 'https://fixture.supabase.co', ACTV_TURNSTILE_SECRET_KEY: 'fixture-secret' };
  const prior = Object.fromEntries(Object.keys(values).map(key => [key, Deno.env.get(key)]));
  const originalFetch = globalThis.fetch;
  let checks = 0;
  try {
    for (const [key, value] of Object.entries(values)) Deno.env.set(key, value);
    globalThis.fetch = async (input) => {
      assert.equal(String(input), 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
      checks++;
      return Response.json({ success: true, hostname: 'wrong.invalid', action: 'checkout' });
    };
    const request = (action: string, challengeToken?: string) => checkoutHandler(new Request('https://fixture.supabase.co/functions/v1/actv-checkout', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, challengeToken }),
    }));
    for (const action of ['start', 'reserve_elements', 'reserve_mp']) {
      const missing = await request(action);
      assert.equal(missing.status, 403);
      assert.equal((await missing.json()).error, 'challenge_required');
      const wrong = await request(action, 'fixture-token');
      assert.equal(wrong.status, 403);
      assert.equal((await wrong.json()).error, 'challenge_required');
    }
    assert.equal(checks, 3);
    const existing = await request('recover_elements');
    assert.equal(existing.status, 400); // Existing recovery proceeds to UUID validation; no challenge required.
    assert.equal(checks, 3);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
