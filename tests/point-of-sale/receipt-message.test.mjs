import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptMessage } from '../../features/point-of-sale/receipt-message.ts';

const participants = Array.from({length: 7}, (_, index) => ({
  registration_id: 'registration-' + index,
  athlete_id: 'athlete-' + index,
  name: 'Participant ' + index,
  surname: 'Synthetic',
  folio: 'FOLIO-' + index,
  phone: '+528685550001',
  package: index === 0 ? 'General' : 'Especial',
  amount_minor: 35000,
  shirt_size: 'M',
  club: 'Private club',
  revision: 0,
  provenance: 'accepted_order',
  entry_allowed: index !== 2,
}));
const receipt = {
  receipt_id: 'synthetic-private-order-id',
  order_id: 'synthetic-private-order-id',
  event_id: 'event-id',
  event_name: 'Synthetic 5K',
  event_date: '2027-01-01',
  issued_at: '2026-12-01T12:00:00Z',
  event_status: 'scheduled',
  payment_status: 'confirmed',
  amount_minor: 245000,
  currency: 'mxn',
  channel: 'cash',
  cashier_id: 'private-actor-id',
  cashier_name: 'Synthetic cashier',
  participants,
};

test('a participant message excludes the other six names, folios and group financial details even on a shared phone', () => {
  const message = receiptMessage(receipt, {kind:'participant', registrationId:'registration-2'}, 'PAGO CONFIRMADO', '$2450.00 MXN', 'Devolución grupal');
  assert.match(message, /Participant 2 Synthetic/);
  assert.match(message, /FOLIO-2/);
  assert.match(message, /Acceso no vigente/);
  for (const other of participants.filter(person => person.registration_id !== 'registration-2')) {
    assert(!message.includes(other.name));
    assert(!message.includes(other.folio));
  }
  for (const privateValue of [receipt.receipt_id, receipt.cashier_id, '2450.00', 'Devolución grupal', 'Private club', participants[0].phone]) {
    assert(!message.includes(privateValue));
  }
});

test('the verified buyer receipt retains all seven folios and the original total without contacts or device details', () => {
  const message = receiptMessage(receipt, {kind:'buyer'}, 'PAGO CONFIRMADO', '$2450.00 MXN', '');
  for (const person of participants) {
    assert(message.includes(person.name));
    assert(message.includes(person.folio));
    assert(!message.includes(person.phone));
  }
  assert.match(message, /2450\.00/);
  assert.match(message, /No es CFDI/);
  assert(!message.includes(receipt.cashier_id));
  assert(!message.includes('Private club'));
});

test('selection cannot fabricate a participant or a historical buyer order', () => {
  assert.throws(() => receiptMessage(receipt,{kind:'participant',registrationId:'missing'},'Pago','$2450',''), /participante válido/);
  const historical = {...receipt,order_id:null,payment_status:'payment_unverified',participants:[participants[2]]};
  assert.throws(() => receiptMessage(historical,{kind:'buyer'},'Histórico','2450',''), /pedido verificado/);
  const message = receiptMessage(historical,{kind:'participant',registrationId:'registration-2'},'Histórico','2450','');
  assert.match(message,/Pago sin validar/);
  assert.match(message,/Acceso no vigente/);
  assert(!message.includes('2450'));
});
