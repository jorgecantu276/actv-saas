import { paymentRouteId } from '../payments/actv-payment-paths.ts';

const key = 'actv:pending-order-claim';
const duration = 30 * 60 * 1000;

export function orderClaimPath(orderId: string, token: string) {
  if (!paymentRouteId(orderId) || !paymentRouteId(token)) return '/mi-actv?pedidos=1#pedidos';
  return '/mi-actv?pedidos=1#pedido=' + orderId + '&token=' + token;
}

export function pendingClaimFromHash(hash: string) {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const orderId = paymentRouteId(fragment.get('pedido'));
  const token = paymentRouteId(fragment.get('token'));
  return orderId && token ? '/registro/estado?orden=' + orderId + '#token=' + token : '';
}

export function rememberPendingClaim(hash: string) {
  const claim = pendingClaimFromHash(hash);
  if (!claim) return;
  try { sessionStorage.setItem(key, JSON.stringify({ claim, expires: Date.now() + duration })); }
  catch { /* The original fragment can still be used in this tab. */ }
}

export function readPendingClaim() {
  const claim = pendingClaimFromHash(window.location.hash);
  if (claim) return claim;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (saved?.expires > Date.now() && /^\/registro\/estado\?orden=[a-f0-9-]{36}#token=[a-f0-9-]{36}$/i.test(saved.claim)) return String(saved.claim);
  } catch { /* An unavailable browser store cannot authorize a claim. */ }
  return '';
}

export function clearPendingClaim() {
  try { sessionStorage.removeItem(key); } catch { /* The verified claim is already complete. */ }
  if (pendingClaimFromHash(window.location.hash)) window.history.replaceState(window.history.state, '', '/mi-actv?pedidos=1#pedidos');
}
