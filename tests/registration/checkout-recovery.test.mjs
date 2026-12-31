import test from 'node:test';
import assert from 'node:assert/strict';
import { clearStripeReturn, loadReservation, orderReturnCredentials, prepareStripeReturn } from '../../features/registration/checkout-recovery.ts';
import { orderClaimPath, pendingClaimFromHash } from '../../features/registration/pending-order-claim.ts';

const eventId='7870ccd4-f4c0-4719-9cdd-d7b49b85a594';
const idempotencyKey='f7a3b24a-7f6f-4ed6-8ea2-9a5d6b4df591';
const identity={eventId,idempotencyKey,provider:'mercadopago'};
const key='actv:race-payment:synthetic';
function storage(value, fail=false) {
  return { getItem: () => value, setItem: () => { if (fail) throw new Error('quota'); }, removeItem: () => {} };
}
test('new checkout rejects read/write failures before sending a reservation', () => {
  assert.equal(loadReservation({getItem(){throw Error('denied');}},key).state,'storage-unavailable');
  assert.equal(loadReservation(storage(null,true),key).state,'storage-unavailable');
  assert.deepEqual(loadReservation(storage(null),key),{state:'ready'});
});
test('a prior provider identity survives storage quota exhaustion and malformed records cannot start a new order', () => {
  assert.deepEqual(loadReservation(storage(JSON.stringify(identity),true),key),{state:'ready',identity});
  for(const value of ['{',JSON.stringify({eventId,idempotencyKey,provider:'other'}),JSON.stringify({eventId})])
    assert.equal(loadReservation(storage(value),key).state,'invalid-record');
});
test('order claim carries only valid UUIDs in the fragment, never query credentials', () => {
  const path=orderClaimPath(eventId,idempotencyKey);
  assert.equal(path,'/mi-actv?pedidos=1#pedido='+eventId+'&token='+idempotencyKey);
  assert.equal(pendingClaimFromHash(path.slice(path.indexOf('#'))),'/registro/estado?orden='+eventId+'#token='+idempotencyKey);
  assert.equal(pendingClaimFromHash('#pedido='+eventId+'&token=wrong'),'');
});

test('Stripe full-page return keeps the original ACTV token in same-tab storage only', () => {
  const entries = new Map();
  const storage = { getItem: key => entries.get(key) ?? null, setItem: (key,value) => entries.set(key,value), removeItem: key => entries.delete(key) };
  const slug = 'race-1', origin = 'https://stage.example.invalid';
  const original = {slug,orderId:eventId,orderToken:idempotencyKey};
  const returnUrl = prepareStripeReturn(storage,origin,original);
  const url = new URL(returnUrl);
  assert.equal(url.pathname,'/carreras/race-1');
  assert.equal(url.searchParams.get('pago'),'retomar');
  assert.equal(url.searchParams.get('orden'),eventId);
  assert(!returnUrl.includes(idempotencyKey));
  url.searchParams.set('payment_intent_client_secret','provider-only');
  assert.deepEqual(orderReturnCredentials(url,slug,()=>storage),{orderId:eventId,orderToken:idempotencyKey,fromStripeReturn:true});
  // Different order, different race, duplicate query, or explicitly invalid
  // token must never substitute a stored original order or create a new one.
  assert.equal(orderReturnCredentials(url,'race-2',()=>storage),null);
  const wrong = new URL(url);wrong.searchParams.set('orden',idempotencyKey);
  assert.equal(orderReturnCredentials(wrong,slug,()=>storage),null);
  const duplicated = new URL(url);duplicated.searchParams.append('orden',eventId);
  assert.equal(orderReturnCredentials(duplicated,slug,()=>storage),null);
  const invalid = new URL(url);invalid.hash='token=invalid';
  assert.equal(orderReturnCredentials(invalid,slug,()=>storage),null);
  const direct = new URL(url);direct.hash='token='+idempotencyKey;
  assert.deepEqual(orderReturnCredentials(direct,slug,()=>{throw Error('disabled')}),{orderId:eventId,orderToken:idempotencyKey,fromStripeReturn:false});
  assert.equal(prepareStripeReturn({setItem(){throw Error('quota')}},origin,original),null);
  assert.equal(prepareStripeReturn({setItem(){},getItem(){return null}},origin,original),null);
  clearStripeReturn(storage,slug);
  assert.equal(orderReturnCredentials(url,slug,()=>storage),null);
});
