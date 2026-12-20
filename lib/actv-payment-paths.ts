export type PaymentScope = { orderId: string } | { eventId: string };

export function paymentRouteId(value: unknown) {
  return typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value) ? value : undefined;
}

export function paymentScope(order: unknown, event: unknown): PaymentScope | undefined {
  const orderId = paymentRouteId(order);
  const eventId = paymentRouteId(event);
  return orderId ? { orderId } : eventId ? { eventId } : undefined;
}

function scopeParams(scope?: PaymentScope) {
  const params = new URLSearchParams();
  if (scope) {
    if ('orderId' in scope) params.set('orden', scope.orderId);
    else params.set('evento', scope.eventId);
  }
  return params;
}

export function paymentPath(scope?: PaymentScope, returnToReports = false) {
  const params = scopeParams(scope);
  if (scope && 'eventId' in scope && returnToReports) params.set('volver', 'reportes');
  const query = params.toString();
  return query ? '/pdv/finanzas?' + query : '/pdv/finanzas';
}

export function operationsPath(eventId?: string, reports = false) {
  return operationsStationPath(eventId, reports && eventId ? 'reports' : 'roster');
}

export function paymentLoginPath(scope?: PaymentScope, returnToReports = false) {
  const params = scopeParams(scope);
  if (scope && 'eventId' in scope && returnToReports) params.set('volver', 'reportes');
  params.set('continuar', 'pagos');
  return '/pdv/carreras?' + params;
}

export type OperationsView = 'roster' | 'sales' | 'kits' | 'reports' | 'settings';
export type OperationsWorkspaceView = OperationsView | 'athletes' | 'intake' | 'clubs' | 'quotes' | 'calendar' | 'users' | 'evidence' | 'privacy' | 'create';
const operationViews: Record<OperationsWorkspaceView, string> = {
  roster: '', sales: 'caja', kits: 'kits', reports: 'reportes', settings: 'configuracion',
  athletes: 'atletas', intake: 'alta', clubs: 'clubes', quotes: 'cotizaciones', calendar: 'calendario',
  users: 'usuarios', evidence: 'evidencias', privacy: 'privacidad', create: 'nueva-carrera',
};
export function operationsView(value: unknown): OperationsWorkspaceView {
  return (Object.entries(operationViews).find(([, query]) => query === value)?.[0] as OperationsWorkspaceView | undefined) ?? 'roster';
}
const stationSlugs: Record<OperationsWorkspaceView, string> = {
  roster: 'folios', sales: 'caja', kits: 'kits', reports: 'reportes', settings: 'ajustes',
  athletes: 'atletas', intake: 'alta', clubs: 'clubes', quotes: 'cotizaciones', calendar: 'calendario',
  users: 'usuarios', evidence: 'evidencias', privacy: 'privacidad', create: 'nueva-carrera',
};

export function operationsViewFromPath(path: string, legacyView?: unknown): OperationsWorkspaceView | undefined {
  if (path === '/operaciones') return operationsView(legacyView);
  if (path === '/pdv' || path === '/pdv/carreras') return 'roster';
  return (Object.entries(stationSlugs).find(([, slug]) => path === '/pdv/' + slug)?.[0] as OperationsWorkspaceView | undefined);
}

export function operationsStationPath(eventId: string | undefined, view: OperationsWorkspaceView = 'roster') {
  const params = new URLSearchParams();
  if (eventId && view !== 'create') params.set('evento', eventId);
  const station = view === 'roster' && !eventId ? 'carreras' : stationSlugs[view];
  return '/pdv/' + station + (params.size ? '?' + params : '');
}
