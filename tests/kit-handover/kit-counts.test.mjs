import test from 'node:test';
import assert from 'node:assert/strict';
import { countOutstandingKits } from '../../features/kit-handover/kit-counts.ts';

test('Preparación por talla separa autorizaciones de revisiones y excluye entregas', () => {
  const item = { paquete_comprado: '5K', atletas: { talla_playera: ' m ' }, kit_pickup_allowed: true };
  const result = countOutstandingKits([
    item, { ...item, kit_pickup_allowed: null }, { ...item, kit_entregado: true },
    { ...item, paquete_comprado: '10K' }, { kit_pickup_allowed: false },
    { ...item, atletas: { talla_playera: 'S' } },
  ]);
  assert.equal(result.authorized, 3);
  assert.equal(result.review, 2);
  assert.deepEqual(result.rows.map(r => [r.packageName, r.size, r.authorized, r.review]), [
    ['5K','S',1,0], ['5K','M',1,1], ['10K','M',1,0], ['Sin paquete','Sin talla',0,1],
  ]);
  assert.deepEqual(countOutstandingKits([]).rows, []);
});
