// Keep timings in this browser's Performance Timeline. Never include query
// strings, order or participant identifiers, request bodies or access tokens.
export function measureOperation(name: string, start: number, ok = true, bytes?: number) {
  if (typeof window === 'undefined' || !window.performance?.measure) return;
  const key = 'actv:' + name;
  try {
    if (performance.getEntriesByName(key, 'measure').length >= 200) performance.clearMeasures(key);
    performance.measure(key, { start, detail: { ok, bytes } });
  } catch { /* Performance APIs vary by device. Measurement cannot block a sale. */ }
}

export const timedFetch: typeof fetch = async (input, init) => {
  if (typeof window === 'undefined') return fetch(input, init);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const name = /\/(?:rest\/v1\/rpc|functions\/v1)\/(actv[-_a-z0-9]+)(?:[?#]|$)/.exec(url)?.[1];
  if (!name) return fetch(input, init);
  const start = performance.now();
  let ok = false;
  try {
    const response = await fetch(input, init);
    ok = response.ok;
    return response;
  } finally {
    measureOperation(name, start, ok);
  }
};
