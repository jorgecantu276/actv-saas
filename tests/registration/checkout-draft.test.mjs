import assert from 'node:assert/strict';
import test from 'node:test';
import { createParticipant, restoreCheckoutDraft, saveCheckoutDraft } from '../../features/registration/checkout-fields.ts';

const key = 'actv:race-draft:same-public-slug';
const race = { id: 'old-edition', name: 'Synthetic race', available: 20, options: [
  { id: 1, name: 'General', amountMinor: 30000, currency: 'mxn' },
  { id: 2, name: 'Special', amountMinor: 50000, currency: 'mxn' },
], registrationPolicy: { required_fields: ['email'], revision: 1 } };
const email = 'test@example.invalid';

function makeStorage() {
  const values = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  } });
}

test('draft is limited to selected race ID, even when public slug is reused', () => {
  makeStorage();
  const participant = { ...createParticipant(race.options), nombre: 'Synthetic', package: 2 };
  saveCheckoutDraft(key, race, email, [participant]);
  assert.equal(restoreCheckoutDraft(key, race).buyerEmail, email);
  assert.equal(restoreCheckoutDraft(key, { ...race, id: 'new-edition' }), null);
  assert.equal(sessionStorage.getItem(key), null);
});

test('draft restores current applicable fields and never restores acceptance', () => {
  makeStorage();
  const participant = { ...createParticipant(race.options), nombre: 'Synthetic', email,
    ciudad: 'Not required', talla_playera: 'L', package: 2, noticeAccepted: true, waiverAccepted: true };
  saveCheckoutDraft(key, race, email, [participant]);
  const stored = JSON.parse(sessionStorage.getItem(key));
  assert.equal(stored.rows[0].ciudad, undefined);
  assert.equal(stored.rows[0].noticeAccepted, undefined);
  const current = { ...race, registrationPolicy: { required_fields: [], revision: 2 }, options: [race.options[0], { ...race.options[1], amountMinor: 51000 }] };
  const restored = restoreCheckoutDraft(key, current).participants[0];
  assert.equal(restored.email, undefined);
  assert.equal(restored.talla_playera, 'L');
  assert.equal(restored.package, '');
  assert.equal(restored.noticeAccepted, false);
  assert.equal(restored.waiverAccepted, false);
});

test('pre-binding legacy drafts are discarded safely', () => {
  makeStorage();
  sessionStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), buyerEmail: email, rows: [{}], packages: race.options }));
  assert.equal(restoreCheckoutDraft(key, race), null);
  assert.equal(sessionStorage.getItem(key), null);
});
