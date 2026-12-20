import assert from 'node:assert/strict';
import test from 'node:test';
import { registrationClosed, registrationFromEvent, registrationUnverified, registrationVerifierForRender } from '../../features/registration/public-registration-policy.ts';

const expected = { eventId: 'race-id', slug: 'a race', date: '2027-01-31' };
const event = { id: expected.eventId, date: expected.date, phase: 'scheduled', sales_paused: false,
  available: 2, options: [{ id: 1 }], paymentProviders: ['stripe'], stripeElementsAvailable: true, onlineRelaySize: null };
const open = { purchaseUrl: '/carreras/a%20race#registration-options', verificationUnavailable: false };

test('ordinary and relay registrations link only with enough places', () => {
  assert.deepEqual(registrationFromEvent(event, expected), open);
  assert.deepEqual(registrationFromEvent({ ...event, onlineRelaySize: 3 }, expected), registrationClosed);
  assert.deepEqual(registrationFromEvent({ ...event, onlineRelaySize: 3, available: 3 }, expected), open);
  assert.deepEqual(registrationFromEvent({ ...event, available: 0 }, expected), registrationClosed);
});

test('unusable Stripe provider cannot advertise buy, while verified Mercado Pago can', () => {
  assert.deepEqual(registrationFromEvent({ ...event, stripeElementsAvailable: false }, expected), registrationClosed);
  assert.deepEqual(registrationFromEvent({ ...event, paymentProviders: ['mercadopago'], stripeElementsAvailable: false }, expected), open);
  assert.deepEqual(registrationFromEvent({ ...event, paymentProviders: ['unsupported'] }, expected), registrationClosed);
});

test('authoritative closure and inconsistent verification stay distinct', () => {
  assert.deepEqual(registrationFromEvent({ ...event, sales_paused: true }, expected), registrationClosed);
  assert.deepEqual(registrationFromEvent({ ...event, phase: 'cancelled', id: '' }, expected), registrationClosed);
  assert.deepEqual(registrationFromEvent({ ...event, id: '', available: 0, options: [] }, expected), registrationClosed);
  assert.deepEqual(registrationFromEvent({ ...event, date: '2027-02-01' }, expected), registrationUnverified);
  assert.deepEqual(registrationFromEvent({ ...event, onlineRelaySize: '3' }, expected), registrationUnverified);
  assert.deepEqual(registrationFromEvent({ ...event, onlineRelaySize: 1 }, expected), registrationUnverified);
  assert.deepEqual(registrationFromEvent(null, expected), registrationUnverified);
});

test('a render verifies an edition once, and later renders always verify again', async () => {
  const calls = [];
  const check = async value => { calls.push(value); return registrationFromEvent(event, value); };
  const verify = registrationVerifierForRender(check);
  const duplicate = await Promise.all([verify(expected), verify({ ...expected })]);
  assert.deepEqual(duplicate, [open, open]);
  assert.equal(calls.length, 1);
  await verify({ ...expected, date: '2027-02-01' });
  await verify({ ...expected, slug: 'other-slug' });
  await verify({ ...expected, eventId: 'other-edition' });
  assert.equal(calls.length, 4);
  assert.deepEqual(await registrationVerifierForRender(check)(expected), open);
  assert.equal(calls.length, 5);
});
