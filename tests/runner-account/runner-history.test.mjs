import test from 'node:test';
import assert from 'node:assert/strict';
import { runnerHistory } from '../../features/runner-account/runner-history.ts';
import { runnerSectionFromHash } from '../../features/runner-account/runner-sections.ts';

const registration = (values) => ({event_id: 'race-1', event_name: 'Carrera ACTV', event_date: '2026-11-15', folio: '001', attended: false, personal: false, achievement_slug: null, ...values});

test('a purchase and a companion attendance do not earn personal milestones', () => {
  const history = runnerHistory([
    registration({personal: true}),
    registration({event_id: 'race-2', attended: true}),
  ], '2026-11-21');
  assert.equal(history.count, 0);
  assert.equal(history.otherPast.length, 2);
  assert.equal(history.nextMilestone.count, 1);
});

test('confirmed personal attendance counts each race once', () => {
  const history = runnerHistory([
    registration({personal: true, attended: true}),
    registration({personal: true, attended: true, folio: '002'}),
    registration({event_id: 'race-2', event_date: '2026-11-21', personal: true, attended: true}),
    registration({event_id: 'race-3', event_date: '2026-12-01', personal: true}),
  ], '2026-11-21');
  assert.equal(history.count, 2);
  assert.deepEqual(history.attended.map((race) => race.event_id), ['race-2', 'race-1']);
  assert.deepEqual(history.upcoming.map((race) => race.event_id), ['race-3']);
  assert.equal(history.nextMilestone.count, 3);
});

test('empty and completed passports have truthful milestone states', () => {
  assert.equal(runnerHistory([], '2026-11-21').count, 0);
  const races = Array.from({length: 10}, (_, index) => registration({event_id: String(index), personal: true, attended: true}));
  const history = runnerHistory(races, '2026-11-21');
  assert.equal(history.count, 10);
  assert.equal(history.nextMilestone, null);
});

test('cancellation and refunds preserve earned attendance without advertising an unusable entry', () => {
  const history = runnerHistory([
    registration({personal: true, attended: true, entry_allowed: false, event_status: 'cancelled'}),
    registration({event_id: 'cancelled-future', event_date: '2027-01-01', event_status: 'cancelled', entry_allowed: false}),
    registration({event_id: 'refunded-future', event_date: '2027-01-02', entry_allowed: false}),
    registration({event_id: 'postponed', event_date: '2027-01-03', event_status: 'postponed'}),
    registration({event_id: 'active-future', event_date: '2027-01-03', entry_allowed: true}),
  ], '2026-11-26');
  assert.equal(history.count, 1);
  assert.deepEqual(history.upcoming.map(race => race.event_id), ['active-future']);
  assert.deepEqual(new Set(history.otherPast.map(race => race.event_id)), new Set(['cancelled-future', 'refunded-future', 'postponed']));
});

test('private pass is the landing page and explicit recovery and profile routes keep their destination', () => {
  assert.equal(runnerSectionFromHash('', false), 'inscripciones');
  assert.equal(runnerSectionFromHash('', true), 'pedidos');
  assert.equal(runnerSectionFromHash('', false, true), 'invitaciones');
  assert.equal(runnerSectionFromHash('#vincular=private', true), 'invitaciones');
  assert.equal(runnerSectionFromHash('#pedido=private', false), 'pedidos');
  assert.equal(runnerSectionFromHash('#recuperar-pedido', false), 'pedidos');
  assert.equal(runnerSectionFromHash('#perfil', false), 'comunidad');
});
