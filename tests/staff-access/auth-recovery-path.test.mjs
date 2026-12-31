import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountReturnPath, passwordRecoveryPath } from '../../shared/auth/auth-recovery-path.ts';
import { GET as rootRoute } from '../../app/route.ts';

test('recovery retains the approved runner or organizer workflow only', () => {
  assert.equal(accountReturnPath('/mi-actv?pedidos=1&token=secret'),'/mi-actv?pedidos=1');
  const event='00000000-0000-4000-8000-000000000001';
  assert.equal(accountReturnPath('/organizadores?evento='+event+'&reanudar=1&inscripcion=1&mercadopago=conectado&token=secret'),
    '/organizadores?evento='+event+'&reanudar=1&inscripcion=1&mercadopago=conectado');
  assert.equal(accountReturnPath('/organizadores?evento='+event+'&seccion=datos&token=secret'), '/organizadores?evento='+event+'&seccion=datos');
  assert.equal(accountReturnPath('/organizadores?evento='+event+'&seccion=unrecognized'), '/organizadores?evento='+event);
  for(const value of ['https://outside.invalid','//outside.invalid/mi-actv','/\\outside.invalid/mi-actv','/operaciones','/mi-actv#access_token=x']) {
    assert.equal(accountReturnPath(value),'/mi-actv');
  }
  assert.equal(new URL(passwordRecoveryPath('/mi-actv?pedidos=1'),'https://synthetic.invalid').searchParams.get('volver'),'/mi-actv?pedidos=1');
});

test('public and staff root entry points stay separate under the reviewed host mapping', () => {
  const route=(host,forwarded)=>rootRoute(new Request('https://synthetic.invalid/',{headers:{host,'x-forwarded-host':forwarded}}));
  assert.equal(route('actv.mx','pdv.actv.mx').headers.get('location'),'/inicio');
  assert.equal(route('www.actv.mx','').headers.get('location'),'/inicio');
  assert.equal(route('staging.actv.mx','').headers.get('location'),'/inicio');
  assert.equal(route('staging-pdv.actv.mx','actv.mx').headers.get('location'),'/pdv');
  assert.equal(route('pdv.actv.mx','actv.mx').headers.get('location'),'/pdv');
  assert.equal(route('internal.invalid','actv.mx').headers.get('location'),'/inicio');
  assert.equal(route('unknown.invalid','unknown.invalid').headers.get('location'),'/inicio');
});

test('PDV station URLs preserve race scope, payment recovery and legacy query compatibility', async () => {
  const { operationsStationPath, operationsViewFromPath, paymentPath, paymentLoginPath, paymentWorkspaceHash, paymentWorkspaceView } = await import('../../features/payments/actv-payment-paths.ts');
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(operationsStationPath(undefined), '/pdv/carreras');
  for (const [view, path] of [['roster','folios'],['sales','caja'],['kits','kits'],['reports','reportes'],['settings','ajustes'],['calendar','calendario'],['athletes','atletas'],['quotes','cotizaciones']]) {
    assert.equal(operationsStationPath(id, view), '/pdv/' + path + '?evento=' + id);
    assert.equal(operationsViewFromPath('/pdv/' + path), view);
  }
  assert.equal(operationsViewFromPath('/operaciones', 'caja'), 'sales');
  assert.equal(operationsViewFromPath('/pdv/unknown'), undefined);
  assert.equal(paymentPath({ eventId: id },true), '/pdv/finanzas?evento=' + id + '&volver=reportes');
  assert.equal(paymentLoginPath({ orderId:id }), '/pdv/carreras?orden=' + id + '&continuar=pagos');
  assert.equal(paymentPath({ eventId:id }, true, 'health'), '/pdv/finanzas?evento=' + id + '&volver=reportes#incidencias');
  assert.equal(paymentLoginPath({ eventId:id }, true, 'outflows'), '/pdv/carreras?evento=' + id + '&volver=reportes&continuar=pagos&pagoVista=movimientos');
  for (const view of ['list', 'outflows', 'health', 'legacy']) assert.equal(paymentWorkspaceView(paymentWorkspaceHash(view)), view);
  assert.equal(paymentWorkspaceView('incidencias'), 'health');
  assert.equal(paymentWorkspaceView('#unrecognized'), 'list');
});
