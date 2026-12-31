import { mpRpc as rpc } from './mercado-pago-mode.ts';
import { HttpError, liveMode } from '../../http.ts';
import { MercadoPagoReadError, getMercadoPagoChargeback } from './mercado-pago.ts';
import { connectedMercadoPago } from './mercado-pago-oauth.ts';

type Job = { case_id: string; version: number; lease: string; order_id: string | null };

export async function reconcileMercadoPagoChargeback(readCase = getMercadoPagoChargeback) {
  const job = await rpc<Job | null>('actv_claim_mp_chargeback', {});
  if (!job) return null;
  const identity = { p_case: job.case_id, p_version: job.version, p_lease: job.lease };
  try {
    const seller = job.order_id ? await connectedMercadoPago(null, job.order_id) : null;
    if (!seller) throw new HttpError(409, 'mercadopago_chargeback_seller_unresolved');
    const result = await readCase(seller.accessToken, seller.collectorId, job.case_id, liveMode());
    await rpc('actv_apply_mp_chargeback', {
      ...identity, p_collector: seller.collectorId, p_payments: result.payments, p_coverage: result.coverage,
    });
  } catch (failure) {
    const wait = failure instanceof MercadoPagoReadError ? failure.retryAfterSeconds : null;
    await rpc(wait === null ? 'actv_note_mp_chargeback' : 'actv_defer_mp_chargeback', { ...identity,
      ...(wait !== null && { p_wait: wait }),
      p_error: failure instanceof HttpError ? failure.code : 'mercadopago_chargeback_lookup_unavailable',
    });
    return { failed: true };
  }
  return { failed: false };
}
