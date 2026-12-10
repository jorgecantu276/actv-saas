import { handler, HttpError, matchesWorkerSecret } from '../_shared/http.ts';
import { reconcileMercadoPagoDirect } from '../_shared/mercado-pago-direct.ts';

export const reconciliationHandler = handler('actv-mercadopago-reconcile', async (request) => {
  if (!await matchesWorkerSecret(request, 'x-actv-mp-reconcile-secret', 'ACTV_MP_RECONCILE_SECRET')) {
    throw new HttpError(401, 'worker_secret_required');
  }
  const deadline = Date.now() + 15_000;
  let attempted = 0;
  while (attempted < 8 && Date.now() < deadline && await reconcileMercadoPagoDirect()) attempted++;
  return { attempted, timeBudgetExceeded: Date.now() >= deadline };
});

export default { fetch: reconciliationHandler };
