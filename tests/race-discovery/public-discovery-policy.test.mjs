import assert from 'node:assert/strict';
import test from 'node:test';
import { editorialPaths, isIndexablePath, isPublicHost } from '../../features/race-discovery/public-discovery-policy.mjs';

test('only the production release on the exact public host permits indexing', () => {
  assert.equal(isPublicHost('actv.mx', 'production'), true);
  for (const host of ['staging-pdv.actv.mx', 'pdv.actv.mx', 'www.actv.mx', 'actv.mx.evil.invalid', 'localhost', null]) {
    assert.equal(Boolean(isPublicHost(host, 'production')), false, String(host));
  }
  for (const environment of ['staging', 'development', 'test']) {
    assert.equal(isPublicHost('actv.mx', environment), false);
  }
});

test('canonical editorial allowlist excludes transactional and account routes', () => {
  assert.equal(editorialPaths.length, new Set(editorialPaths).size);
  for (const path of ['/inicio', '/carreras', '/eventos', '/clubs', '/nosotros', '/cronicas/5k-10a-contas', '/icon-public.png']) {
    assert(isIndexablePath(path), path);
  }
  for (const path of ['/pdv', '/pdv/folios', '/pdv/finanzas', '/operaciones', '/mi-actv', '/organizadores', '/pagos', '/registro/estado', '/carreras/race', '/cronicas/5k-10a-contas/fotos', '/recuperar', '/ajustes', '/api/version', '/privacidad']) {
    assert(!isIndexablePath(path), path);
    assert(!editorialPaths.includes(path), path);
  }
});
