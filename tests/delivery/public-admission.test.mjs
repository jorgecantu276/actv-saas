import assert from 'node:assert/strict';
import test from 'node:test';
import { syntheticAdmission, verifyPublicAdmission, turnstileTestSecretKey } from '../../supabase/functions/_shared/public-admission.ts';

test('admission cannot be bypassed by a hosted or live backend', () => {
  assert.equal(syntheticAdmission('test', 'http://localhost:3000', 'http://127.0.0.1:54321'), true);
  assert.equal(syntheticAdmission('test', 'http://localhost:3000', 'https://project.supabase.co'), false);
  assert.equal(syntheticAdmission('live', 'http://localhost:3000', 'http://127.0.0.1:54321'), false);
  assert.equal(syntheticAdmission('test', 'https://staging.actv.mx', 'https://project.supabase.co'), false);
});

test('admission checks provider response, action and hostname before atomically consuming the proof', async () => {
  const seen = new Set();
  const consume = async digest => {
    assert.match(digest, /^[a-f0-9]{64}$/);
    if (seen.has(digest)) return false;
    seen.add(digest); return true;
  };
  const options = { secret: 'fixture-secret', token: 'fixture-token', origin: 'https://staging.actv.mx', action: 'checkout', consume };
  const verified = { success: true, hostname: 'staging.actv.mx', action: 'checkout' };
  const fetcher = result => async (url, request) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(request.redirect, 'error');
    return Response.json(result);
  };
  for (const response of [{...verified,success:false},{...verified,hostname:'other.invalid'},{...verified,action:'quote'}]) {
    assert.equal(await verifyPublicAdmission({...options,fetcher:fetcher(response)}), 'challenge_required');
  }
  assert.equal(seen.size,0);
  assert.equal(await verifyPublicAdmission({...options,fetcher:fetcher(verified)}),'verified');
  assert.equal(await verifyPublicAdmission({...options,fetcher:fetcher(verified)}),'challenge_required');
  assert.equal(await verifyPublicAdmission({...options,token:null,fetcher:fetcher(verified)}),'challenge_required');
  assert.equal(await verifyPublicAdmission({...options,secret:undefined,fetcher:fetcher(verified)}),'challenge_unavailable');
  assert.equal(await verifyPublicAdmission({...options,secret:'1x0000000000000000000000000000000AA',fetcher:fetcher(verified)}),'challenge_unavailable');
  assert.equal(await verifyPublicAdmission({...options,fetcher:async()=>{throw Error('offline');}}),'challenge_unavailable');
});


test('Cloudflare dummy proof is usable repeatedly only on the exact synthetic staging target', async () => {
  const options = { mode:'test', origin:'https://staging.actv.mx', backend:'https://fwbvbppwixzbearrlsza.supabase.co',
    secret:turnstileTestSecretKey, token:'XXXX.DUMMY.TOKEN.XXXX', action:'checkout',
    consume: async () => { throw Error('Dummy tokens must not enter the real replay ledger'); },
    fetcher: async () => Response.json({ success:true, hostname:'example.com' }) };
  assert.equal(await verifyPublicAdmission(options),'verified');
  assert.equal(await verifyPublicAdmission({...options,action:'quote'}),'verified');
  for (const blocked of [{mode:'live'},{origin:'https://actv.mx'},{backend:'https://ndjqyootqtnygyzhbjrz.supabase.co'},{backend:undefined}]) {
    assert.equal(await verifyPublicAdmission({...options,...blocked,fetcher:async()=>{throw Error('must not contact provider');}}),'challenge_unavailable');
  }
  assert.equal(await verifyPublicAdmission({...options,token:null}),'challenge_required');
  assert.equal(await verifyPublicAdmission({...options,token:'arbitrary-nonempty',fetcher:async()=>{throw Error('must not contact provider');}}),'challenge_required');
  assert.equal(await verifyPublicAdmission({...options,fetcher:async()=>Response.json({success:false})}),'challenge_required');
  assert.equal(await verifyPublicAdmission({...options,fetcher:async()=>Response.json({success:true,hostname:'staging.actv.mx',action:'checkout'})}),'challenge_required');
});
