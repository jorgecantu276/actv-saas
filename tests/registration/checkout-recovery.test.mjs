import test from 'node:test';
import assert from 'node:assert/strict';
import { loadReservation } from '../../features/registration/checkout-recovery.ts';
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
