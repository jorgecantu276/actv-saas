import assert from 'node:assert/strict';
import { createOAuthProof, decryptOAuthSecret, encryptOAuthSecret } from './mercado-pago-oauth-crypto.ts';

Deno.test('OAuth proof and encrypted verifier are unique and bound to organizer and mode', async () => {
  const organizer = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const key = crypto.getRandomValues(new Uint8Array(32));
  const first = await createOAuthProof(), second = await createOAuthProof();
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.verifier, second.verifier);
  assert.match(first.stateHash, /^[a-f0-9]{64}$/);
  assert.match(first.challenge, /^[A-Za-z0-9_-]{43}$/);
  const sealed = await encryptOAuthSecret(first.verifier, key, organizer, false);
  assert(!sealed.includes(first.verifier));
  assert.equal(await decryptOAuthSecret(sealed, key, organizer, false), first.verifier);
  await assert.rejects(decryptOAuthSecret(sealed, key, other, false));
  await assert.rejects(decryptOAuthSecret(sealed, key, organizer, true));
  await assert.rejects(decryptOAuthSecret(sealed, crypto.getRandomValues(new Uint8Array(32)), organizer, false));
  await assert.rejects(decryptOAuthSecret(`${sealed}A`, key, organizer, false));
  await assert.rejects(encryptOAuthSecret(first.verifier, new Uint8Array(16), organizer, false));
});
