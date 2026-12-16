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

export function paymentPath(scope?: PaymentScope) {
  const query = scopeParams(scope).toString();
  return query ? '/pagos?' + query : '/pagos';
}

export function paymentLoginPath(scope?: PaymentScope) {
  const params = scopeParams(scope);
  params.set('continuar', 'pagos');
  return '/operaciones?' + params;
}
