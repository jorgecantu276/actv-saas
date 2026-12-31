const internalOrigin = 'https://actv.invalid';

export function accountReturnPath(value: string | undefined): string {
  if (!value?.startsWith('/')) return '/mi-actv';
  const url = URL.parse(value, internalOrigin);
  if (!url || url.origin !== internalOrigin || url.hash || !['/mi-actv', '/organizadores'].includes(url.pathname)) return '/mi-actv';
  const allowed = new URLSearchParams();
  if (url.pathname === '/mi-actv' && url.searchParams.get('pedidos') === '1') {
    allowed.set('pedidos', '1');
    if (url.searchParams.get('asistencia') === '1') allowed.set('asistencia', '1');
  }
  if (url.pathname === '/mi-actv' && !allowed.has('pedidos') && url.searchParams.get('invitaciones') === '1') {
    allowed.set('invitaciones', '1');
  }
  if (url.pathname === '/organizadores') {
    const event = url.searchParams.get('evento');
    if (event && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(event)) allowed.set('evento', event);
    if (url.searchParams.get('reanudar') === '1') allowed.set('reanudar', '1');
    if (url.searchParams.get('inscripcion') === '1') allowed.set('inscripcion', '1');
    const payment = url.searchParams.get('mercadopago');
    if (payment === 'conectado' || payment === 'error') allowed.set('mercadopago', payment);
    const section = url.searchParams.get('seccion');
    if (allowed.has('evento') && section && ['resumen', 'datos', 'inscripcion', 'cobros'].includes(section)) allowed.set('seccion', section);
  }
  return url.pathname + (allowed.size ? '?' + allowed.toString() : '');
}

export function passwordRecoveryPath(returnPath: string): string {
  return '/recuperar?' + new URLSearchParams({ volver: accountReturnPath(returnPath) }).toString();
}
