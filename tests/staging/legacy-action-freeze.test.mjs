import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { crearAccesoUsuario, actualizarContrasenaUsuario } from '../../ops/legacy-containment/usuarios.freeze.ts';

test('legacy freeze template makes provisioning and password-change entry points fail closed', async () => {
  const source = readFileSync(new URL('../../ops/legacy-containment/usuarios.freeze.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|createClient\s*\(|fetch\s*\(|auth\.admin|SUPABASE_SERVICE_ROLE_KEY/);
  for (const input of [null, {}, { rol: 'Administrador', uid: 'synthetic', password: 'synthetic' }]) {
    assert.deepEqual(await crearAccesoUsuario(input), {
      success: false, error: 'La administración de accesos está temporalmente suspendida. Contacta al administrador de ACTV.',
    });
  }
  assert.equal((await actualizarContrasenaUsuario('synthetic', 'synthetic')).success, false);
});
