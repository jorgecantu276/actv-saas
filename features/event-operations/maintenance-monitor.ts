const repository = 'jorgecantu276/actv-saas';
const api = 'https://api.github.com/repos/' + repository + '/actions';
const shaPattern = /^[0-9a-f]{40}$/;
export const monitorFreshMs = 30 * 60 * 1000;
export type Monitor = {
  state: 'unknown' | 'pending' | 'skipped' | 'stale' | 'passed' | 'failed';
  observedAt?: string;
  run?: string;
  workflowSha?: string;
};

type Run = { id: number; run_attempt: number; display_title: string; head_branch: string; head_sha: string;
  event: string; status: string; conclusion: string; path: string; head_repository?: { full_name: string } };
type Job = { name: string; steps?: { name: string; conclusion: string; completed_at: string }[] };

async function readMetadata(url: string) {
  const response = await fetch(url, { headers: { Accept: 'application/vnd.github+json' },
    cache: 'no-store', signal: AbortSignal.timeout(3500) });
  if (!response.ok) throw new Error('Monitor metadata unavailable');
  return response.json();
}

export async function readMaintenanceMonitor(target: string, sha: string | null, mode: string,
  read = readMetadata, now = Date.now()): Promise<Monitor> {
  if (!sha || !shaPattern.test(sha) || !((target === 'staging' && mode === 'sandbox') ||
    (target === 'production' && mode === 'live'))) return { state: 'unknown' };
  try {
    const { workflow_runs: runs }: { workflow_runs: Run[] } = await read(api + '/workflows/ops-health.yml/runs?per_page=50');
    const run = runs.find(row => row.display_title === 'ACTV health / ' + target + ' / ' + sha &&
      row.path === '.github/workflows/ops-health.yml' && row.head_repository?.full_name === repository &&
      shaPattern.test(row.head_sha) && (row.head_branch === 'main' || row.head_sha === sha) &&
      ['schedule', 'workflow_dispatch'].includes(row.event));
    if (!run || !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt)) return { state: 'unknown' };
    const attempt = '/runs/' + run.id + '/attempts/' + run.run_attempt;
    const provenance = { run: 'https://github.com/' + repository + '/actions' + attempt, workflowSha: run.head_sha };
    if (run.status !== 'completed') return { state: 'pending', ...provenance };
    if (run.conclusion === 'skipped') return { state: 'skipped', ...provenance };
    const { jobs }: { jobs: Job[] } = await read(api + attempt + '/jobs?per_page=10');
    const step = jobs.find(job => job.name === 'probe')?.steps?.find(s => s.name === 'Check exact target and operational signals');
    if (step?.conclusion === 'skipped') return { state: 'skipped', ...provenance };
    if (!step || !['success','failure'].includes(step.conclusion)) return { state: 'unknown', ...provenance };
    const age = now - Date.parse(step.completed_at);
    if (!Number.isFinite(age) || age < -60000) return { state: 'unknown', ...provenance };
    const evidence = { ...provenance, observedAt: step.completed_at };
    if (age > monitorFreshMs) return { state: 'stale', ...evidence };
    if (step.conclusion === 'failure') return { state: 'failed', ...evidence };
    return { state: run.conclusion === 'success' ? 'passed' : 'unknown', ...evidence };
  } catch {
    return { state: 'unknown' };
  }
}

// Only public workflow evidence is shared. The short cache coalesces multiple
// consoles polling one process and never caches manager authorization or data.
let latest: { key: string; expires: number; reading: Promise<Monitor> } | undefined;
export async function currentMaintenanceMonitor(target: string, sha: string | null, mode: string): Promise<Monitor> {
  const key = [target, sha, mode].join('/');
  const now = Date.now();
  if (!latest || latest.key !== key || now >= latest.expires) {
    latest = { key, expires: now + 180000, reading: readMaintenanceMonitor(target, sha, mode) };
  }
  const monitor = await latest.reading;
  if (monitor.observedAt && (monitor.state === 'passed' || monitor.state === 'failed') &&
      now - Date.parse(monitor.observedAt) > monitorFreshMs) return { ...monitor, state: 'stale' };
  return monitor;
}
