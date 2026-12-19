import { createHash, timingSafeEqual } from 'node:crypto';

const noStore = { 'Cache-Control': 'no-store, max-age=0' };
const digest = (value: string) => createHash('sha256').update(value).digest();

type HealthIdentity = { sourceSha: string | null; releaseId: string | null };
type HealthSummary = { mode: string; observed_at: string; sample_age_seconds: number | null; signals: string[]; status: 'healthy' | 'degraded' };

function isSummary(value: unknown, mode: string): value is HealthSummary {
  if (!value || typeof value !== 'object') return false;
  const row = value as HealthSummary;
  return row.mode === mode && typeof row.observed_at === 'string' && Number.isFinite(Date.parse(row.observed_at))
    && (row.sample_age_seconds === null || Number.isSafeInteger(row.sample_age_seconds))
    && Array.isArray(row.signals) && row.signals.length <= 40
    && row.signals.every(signal => typeof signal === 'string' && /^[a-z_]{1,64}$/.test(signal))
    && ((row.status === 'healthy' && row.signals.length === 0 && row.sample_age_seconds !== null)
      || (row.status === 'degraded' && row.signals.length > 0));
}

export async function operationalHealthResponse(request: Request, options: {
  env: NodeJS.ProcessEnv; identity: HealthIdentity; loadSummary: (liveMode: boolean) => Promise<unknown>;
}) {
  const { env, identity, loadSummary } = options;
  const token = env.ACTV_OPS_HEALTH_TOKEN;
  const authorization = request.headers.get('authorization') ?? '';
  if (!token || token.length < 32 || /\s/.test(token) || !timingSafeEqual(digest(authorization), digest(`Bearer ${token}`))) {
    return Response.json({ status: 'unauthorized' }, { status: 401, headers: noStore });
  }
  const mode = env.ACTV_PUBLIC_RACE_MODE === 'test' ? 'sandbox' : env.ACTV_PUBLIC_RACE_MODE;
  if (mode !== 'sandbox' && mode !== 'live') {
    return Response.json({ status: 'unavailable', signals: ['health_mode_unconfigured'] }, { status: 503, headers: noStore });
  }
  const build = { sourceSha: identity.sourceSha, releaseId: identity.releaseId };
  try {
    const summary = await loadSummary(mode === 'live');
    if (!isSummary(summary, mode)) throw new Error('Invalid aggregate');
    const response = { status: summary.status, mode, observedAt: summary.observed_at, sampleAgeSeconds: summary.sample_age_seconds,
      signals: summary.signals, build };
    return Response.json(response, { status: summary.status === 'healthy' ? 200 : 503, headers: noStore });
  } catch {
    return Response.json({ status: 'unavailable', mode, signals: ['health_database_unavailable'], build }, { status: 503, headers: noStore });
  }
}
