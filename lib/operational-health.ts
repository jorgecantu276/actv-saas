import { createHash, timingSafeEqual } from 'node:crypto';

const noStore = { 'Cache-Control': 'no-store, max-age=0' };
const digest = (value: string) => createHash('sha256').update(value).digest();

type HealthIdentity = { sourceSha: string | null; releaseId: string | null };
const backlogCounts = ['provider_orders_overdue', 'expired_orders_without_provider_reference', 'orders_require_review',
  'mercadopago_attempts_overdue', 'mercadopago_lookup_unmatched_overdue'] as const;
const backlogAges = ['oldest_provider_order_age_seconds', 'oldest_expired_without_provider_reference_seconds',
  'oldest_review_order_age_seconds'] as const;
type Backlog = Record<typeof backlogCounts[number], number> & Record<typeof backlogAges[number], number | null>;
type HealthSummary = { mode: string; observed_at: string; sample_age_seconds: number | null; signals: string[];
  status: 'healthy' | 'degraded'; backlog: Backlog };

/** Project only the fixed numeric fields; never relay raw database records. */
export function readHealthBacklog(value: unknown): Backlog | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const nonnegative = (number: unknown): number is number => typeof number === 'number' && Number.isSafeInteger(number) && number >= 0;
  if (!backlogCounts.every(key => nonnegative(row[key]))
    || !backlogAges.every(key => row[key] === null || nonnegative(row[key]))) return null;
  return Object.fromEntries([...backlogCounts, ...backlogAges].map(key => [key, row[key]])) as Backlog;
}

export function healthBacklogSignals(backlog: Backlog): string[] {
  return backlogCounts.filter(key => key !== 'expired_orders_without_provider_reference' && backlog[key] > 0);
}

function isSummary(value: unknown, mode: string): value is HealthSummary {
  if (!value || typeof value !== 'object') return false;
  const row = value as HealthSummary;
  return row.mode === mode && typeof row.observed_at === 'string' && Number.isFinite(Date.parse(row.observed_at))
    && (row.sample_age_seconds === null || Number.isSafeInteger(row.sample_age_seconds))
    && Array.isArray(row.signals) && row.signals.length <= 40
    && row.signals.every(signal => typeof signal === 'string' && /^[a-z_]{1,64}$/.test(signal))
    && readHealthBacklog(row.backlog) !== null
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
    const backlog = readHealthBacklog(summary.backlog)!;
    // Keep the HTTP health contract fail-closed even if an older or inconsistent
    // database response labels a missing or stale sampler as healthy.
    const samplerSignals = summary.sample_age_seconds === null ? ['health_sampler_missing']
      : summary.sample_age_seconds > 180 || summary.sample_age_seconds < -60 ? ['health_sampler_stale'] : [];
    const signals = [...new Set([...summary.signals, ...samplerSignals, ...healthBacklogSignals(backlog)])];
    const status = signals.length ? 'degraded' : summary.status;
    const response = { status, mode, observedAt: summary.observed_at, sampleAgeSeconds: summary.sample_age_seconds,
      signals, backlog, build };
    return Response.json(response, { status: status === 'healthy' ? 200 : 503, headers: noStore });
  } catch {
    return Response.json({ status: 'unavailable', mode, signals: ['health_database_unavailable'], build }, { status: 503, headers: noStore });
  }
}
