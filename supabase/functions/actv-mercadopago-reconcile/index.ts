import { reconcileMercadoPagoSettlement } from '../_shared/payments/mercado-pago/mercado-pago-settlements.ts';
import { mpRpc, servicingMode } from '../_shared/payments/mercado-pago/mercado-pago-mode.ts';
import { handler, HttpError, matchesWorkerSecret, rpc } from '../_shared/http.ts';
import { reconcileMercadoPagoKnownRefund } from '../_shared/payments/mercado-pago/mercado-pago-refunds.ts';
import { reconcileMercadoPagoDirect } from '../_shared/payments/mercado-pago/mercado-pago-direct.ts';

import { reconcileMercadoPagoChargeback } from '../_shared/payments/mercado-pago/mercado-pago-chargebacks.ts';

export const reconciliationHandler = handler('actv-mercadopago-reconcile', async (request) => {
  const mode = servicingMode();
  if (mode && Deno.env.get('ACTV_MP_LIVE_RECONCILE_SECRET') === Deno.env.get('ACTV_MP_RECONCILE_SECRET')) {
    throw new HttpError(503, 'mercadopago_servicing_disabled');
  }
  if (!await matchesWorkerSecret(request, 'x-actv-mp-reconcile-secret', mode ? 'ACTV_MP_LIVE_RECONCILE_SECRET' : 'ACTV_MP_RECONCILE_SECRET')) {
    throw new HttpError(401, 'worker_secret_required');
  }
  const recordHealth = (healthy: boolean) => rpc('actv_record_worker_health', {
    p_live_mode: mode, p_worker: 'mercadopago_reconciliation', p_healthy: healthy,
  });
  const deadline = Date.now() + 15_000;
  let releasesChecked = 0;
  let releasesForReview = 0;
  let attempted = 0;
  let failed = 0;
  let expiredClosed = 0;
  let refund: Awaited<ReturnType<typeof reconcileMercadoPagoKnownRefund>> = null;
  let chargeback: Awaited<ReturnType<typeof reconcileMercadoPagoChargeback>> = null;
  try {
    expiredClosed = await mpRpc<number>('actv_close_expired_mp_orders', { p_limit: 20 });
    chargeback = await reconcileMercadoPagoChargeback();
    if (Date.now() < deadline) refund = await reconcileMercadoPagoKnownRefund();
    while (attempted < 8 && Date.now() < deadline) {
      const result = await reconcileMercadoPagoDirect();
      if (!result) break;
      attempted++;
      if (result.failed) failed++;
    }
    if (mode || Deno.env.get('ACTV_MP_TEST_SETTLEMENTS') === 'enabled') {
      while (releasesChecked < 4 && Date.now() < deadline) {
        const result = await reconcileMercadoPagoSettlement();
        if (!result) break;
        releasesChecked++;
        if (result === 'review' || result === 'adjusted') releasesForReview++;
      }
    }
  } catch (cause) {
    try {
      await recordHealth(false);
    } catch {
      console.error(JSON.stringify({ component: 'actv-mercadopago-reconcile', code: 'worker_health_write_failed' }));
    }
    throw cause;
  }
  const timeBudgetExceeded = Date.now() >= deadline;
  const chargebackFailed = chargeback?.failed ?? false;
  const refundFailed = refund?.failed ?? false;
  await recordHealth(!timeBudgetExceeded && failed === 0 && !chargebackFailed && !refundFailed);
  return { releasesChecked, releasesForReview, attempted, failed, expiredClosed, chargebackAttempted: Boolean(chargeback), chargebackFailed, refundAttempted: Boolean(refund), refundFailed, timeBudgetExceeded };
});

const server = { fetch: reconciliationHandler };
export default server;
