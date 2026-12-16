import { handler, HttpError, matchesWorkerSecret } from '../_shared/http.ts';
import { reconcileMercadoPagoDirect } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';

import { reconcileMercadoPagoChargeback } from '../_shared/payments/mercado-pago/mercado-pago-chargebacks.ts';

export const reconciliationHandler = handler('actv-mercadopago-reconcile', async (request) => {
  if (!await matchesWorkerSecret(request, 'x-actv-mp-reconcile-secret', 'ACTV_MP_RECONCILE_SECRET')) {
    throw new HttpError(401, 'worker_secret_required');
  }
  const deadline = Date.now() + 15_000;
  const chargebackAttempted = await reconcileMercadoPagoChargeback();
  let attempted = 0;
  let failed = 0;
  while (attempted < 8 && Date.now() < deadline) {
    const result = await reconcileMercadoPagoDirect();
    if (!result) break;
    attempted++;
    if (result.failed) failed++;
  }
  return { attempted, failed, chargebackAttempted, timeBudgetExceeded: Date.now() >= deadline };
});

export default { fetch: reconciliationHandler };
