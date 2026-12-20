import assert from 'node:assert/strict';
import { checkoutReservationFailure, parseItems } from './orders.ts';

const runner = { nombre:'Runner', apellido:'Fixture', telefono:'8685550100',
  telefono_emergencia:'8685550101', talla_playera:'M', package:1 };

Deno.test('online relay marker survives parsing while ordinary and staff requests stay compatible', () => {
  assert.deepEqual(parseItems([runner],false),[runner]);
  assert.deepEqual(parseItems([{...runner,relay_size:3}],false),[{...runner,relay_size:3}]);
  for (const size of [0,1,21,3.5,'3',null]) {
    assert.throws(()=>parseItems([{...runner,relay_size:size}],false));
  }
  assert.deepEqual(parseItems([{athlete_id:'a1760000-0000-4000-8000-000000000001',package:1,relay_size:3}],true),
    [{athlete_id:'a1760000-0000-4000-8000-000000000001',package:1}]);
  assert.equal(checkoutReservationFailure({code:'23514',message:'Modalidad de inscripción cambió'})?.message,'checkout_reservation_changed');
});
