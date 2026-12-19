import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountReturnPath, passwordRecoveryPath } from '../lib/auth-recovery-path.ts';
import { GET as rootRoute } from '../app/route.ts';

test('recovery retains the approved runner or organizer workflow only', () => {
  assert.equal(accountReturnPath('/mi-actv?pedidos=1&token=secret'),'/mi-actv?pedidos=1');
  const event='00000000-0000-4000-8000-000000000001';
  assert.equal(accountReturnPath('/organizadores?evento='+event+'&reanudar=1&inscripcion=1&mercadopago=conectado&token=secret'),
    '/organizadores?evento='+event+'&reanudar=1&inscripcion=1&mercadopago=conectado');
  for(const value of ['https://outside.invalid','//outside.invalid/mi-actv','/\\outside.invalid/mi-actv','/operaciones','/mi-actv#access_token=x']) {
    assert.equal(accountReturnPath(value),'/mi-actv');
  }
  assert.equal(new URL(passwordRecoveryPath('/mi-actv?pedidos=1'),'https://synthetic.invalid').searchParams.get('volver'),'/mi-actv?pedidos=1');
});

test('public and staff root entry points stay separate under the reviewed host mapping', () => {
  const route=(host,forwarded)=>rootRoute(new Request('https://synthetic.invalid/',{headers:{host,'x-forwarded-host':forwarded}}));
  assert.equal(route('actv.mx','pdv.actv.mx').headers.get('location'),'/inicio');
  assert.equal(route('www.actv.mx','').headers.get('location'),'/inicio');
  assert.equal(route('pdv.actv.mx','actv.mx').headers.get('location'),'/operaciones');
  assert.equal(route('internal.invalid','actv.mx').headers.get('location'),'/inicio');
  assert.equal(route('unknown.invalid','unknown.invalid').headers.get('location'),'/operaciones');
});
