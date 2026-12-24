import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { healthBacklogSignals, readHealthBacklog } from '../lib/operational-health.ts';

export function probeConfiguration(env) {
  const origin = new URL(env.ACTV_HEALTH_PROBE_ORIGIN);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname);
  if ((origin.protocol !== 'https:' && !(loopback && origin.protocol === 'http:')) || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash) throw new Error('Expected an HTTPS application origin');
  const token = env.ACTV_OPS_HEALTH_TOKEN;
  if (!token || token.length < 32 || /\s/.test(token)) throw new Error('Monitor token is missing or invalid');
  const mode = env.ACTV_HEALTH_EXPECTED_MODE;
  const sourceSha = env.ACTV_HEALTH_EXPECTED_SHA;
  if (!['sandbox','live'].includes(mode) || !/^[a-f0-9]{40}$/.test(sourceSha ?? '')) throw new Error('Expected mode and exact source SHA required');
  return { endpoint: new URL('/api/ops-health', origin), token, mode, sourceSha };
}

export async function probeHealth(config, fetcher = fetch, now = () => Date.now()) {
  const observedAt = new Date(now()).toISOString();
  const result = (ok, signals, backlog = null) => ({ ok, observedAt, mode: config.mode, sourceSha: config.sourceSha, signals, backlog });
  let response;
  try {
    response = await fetcher(config.endpoint, { headers: { Authorization: `Bearer ${config.token}` },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000) });
  } catch { return result(false, ['application_unreachable']); }
  if (![200,503].includes(response.status)) return result(false, [`http_${response.status}`]);
  let payload;
  try { payload = await response.json(); } catch { return result(false, ['invalid_health_response']); }
  if (payload?.mode !== config.mode || payload.build?.sourceSha !== config.sourceSha) return result(false, ['release_or_mode_mismatch']);
  if (!Array.isArray(payload.signals) || payload.signals.length > 40 || !payload.signals.every(value => typeof value === 'string' && /^[a-z_]{1,64}$/.test(value))) {
    return result(false, ['invalid_health_response']);
  }
  const backlog = readHealthBacklog(payload.backlog);
  if ((payload.status === 'healthy' || payload.status === 'degraded') && !backlog) {
    return result(false, ['invalid_health_response']);
  }
  const signals = backlog ? [...new Set([...payload.signals, ...healthBacklogSignals(backlog)])] : payload.signals;
  if (response.status !== 200 || payload.status !== 'healthy' || signals.length) {
    return result(false, signals.length ? signals : ['health_degraded'], backlog);
  }
  const age = now() - Date.parse(payload.observedAt);
  if (!Number.isFinite(age) || age > 180000 || age < -60000 || !Number.isSafeInteger(payload.sampleAgeSeconds)
    || payload.sampleAgeSeconds > 180 || payload.sampleAgeSeconds < -60) return result(false, ['stale_health_response'], backlog);
  return result(true, [], backlog);
}

export async function probeHealthWithTransportRetry(config, fetcher = fetch, now = () => Date.now(), wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  let result = await probeHealth(config, fetcher, now);
  for (const delay of [2000, 4000]) {
    if (result.signals.length !== 1 || result.signals[0] !== 'application_unreachable') break;
    await wait(delay);
    result = await probeHealth(config, fetcher, now);
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await probeHealthWithTransportRetry(probeConfiguration(process.env));
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 2;
  } catch {
    console.error('Health probe configuration invalid; check origin, token, expected mode and SHA.');
    process.exitCode = 1;
  }
}
