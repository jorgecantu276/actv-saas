import { env, HttpError, liveMode, rpc } from '../../http.ts';

// Live servicing is opt-in on one backend. It cannot enable the checkout adapter.
export function servicingMode() {
  if (!liveMode()) return false;
  const backend = URL.parse(env('SUPABASE_URL'));
  if (!backend || backend.protocol !== 'https:' ||
      backend.origin !== Deno.env.get('ACTV_MP_LIVE_SERVICING_ORIGIN')) {
    throw new HttpError(503, 'mercadopago_servicing_disabled');
  }
  return true;
}

// Keep old database signatures for a rolling upgrade of the sandbox handlers.
export function mpRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  return servicingMode()
    ? rpc<T>(name + '_mode', { ...args, p_live_mode: true })
    : rpc<T>(name, args);
}
