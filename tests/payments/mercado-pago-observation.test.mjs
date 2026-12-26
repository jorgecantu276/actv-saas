import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mercadoPagoCaptureDescription } from '../../features/payments/mercado-pago-observation.ts';

test('provider capture display distinguishes accredited payments from conflicting challenge evidence', () => {
  assert.equal(mercadoPagoCaptureDescription({ status: 'pending', statusDetail: 'pending_challenge', captured: true }), 'Estado e indicador de captura requieren conciliación');
  assert.equal(mercadoPagoCaptureDescription({ status: 'approved', statusDetail: 'accredited', captured: false }), 'Estado e indicador de captura requieren conciliación');
  assert.equal(mercadoPagoCaptureDescription({ status: 'approved', statusDetail: 'accredited', captured: true }), 'Captura informada por Mercado Pago');
  assert.equal(mercadoPagoCaptureDescription({ status: 'rejected', statusDetail: 'cc_rejected', captured: false }), 'El proveedor informa que no hay captura');
  assert.equal(mercadoPagoCaptureDescription({ status: 'pending', statusDetail: 'pending_challenge', captured: null }), 'Captura por verificar');
});
