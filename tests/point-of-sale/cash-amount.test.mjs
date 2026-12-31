import test from 'node:test';
import assert from 'node:assert/strict';
import { centavos, addCash, maxCash, cashDifference, tenderOptions } from '../../features/point-of-sale/cash-amount.ts';

test('Los toques suman en centavos sin superar el límite de caja', () => {
  const total = addCash(addCash('', 10000), 5000);
  assert.equal(total, '150.00');
  assert.equal(addCash(total, 50), '150.50');
  assert.equal(centavos('150,50'), 15050);
  assert.equal(addCash('1000000', 50), null);
  assert.equal(centavos('1.005'), null);
  assert.equal(centavos('-1'), null);
  assert.equal(centavos(''), null);
});

test('El corte distingue faltante, sobrante y caja cuadrada', () => {
  assert.equal(cashDifference(15000, 15000), 'Caja cuadrada');
  assert.match(cashDifference(14950, 15000), /Faltan .*0[.]50/);
  assert.match(cashDifference(15100, 15000), /Sobran .*1[.]00/);
});

test('El cobro ofrece billetes suficientes y evita repetir el importe exacto', () => {
  assert.deepEqual(tenderOptions(35000), [36000, 40000, 50000]);
  assert.deepEqual(tenderOptions(maxCash), []);
});
