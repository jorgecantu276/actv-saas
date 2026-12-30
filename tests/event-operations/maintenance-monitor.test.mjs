import test from 'node:test';
import assert from 'node:assert/strict';
import { readMaintenanceMonitor } from '../../features/event-operations/maintenance-monitor.ts';

const sha = 'c'.repeat(40);
const now = Date.UTC(2026, 11, 28, 12);
const run = { id: 24, run_attempt: 2, display_title: 'ACTV health / staging / ' + sha,
  event: 'schedule', status: 'completed', conclusion: 'success', head_branch: 'main', head_sha: 'd'.repeat(40),
  path: '.github/workflows/ops-health.yml', head_repository: { full_name: 'jorgecantu276/actv-saas' } };
const step = { name: 'Check exact target and operational signals', conclusion: 'success', completed_at: new Date(now - 50000).toISOString() };
async function evaluate(runs, result = step) {
  return readMaintenanceMonitor('staging', sha, 'sandbox', async url => {
    if (url.includes('/workflows/')) return { workflow_runs: runs };
    assert.match(url, /\/runs\/24\/attempts\/2\/jobs\?/);
    return { jobs: [{ name: 'probe', steps: [result] }] };
  }, now);
}
test('only a completed, fresh, target-bound probe step from the expected repo is credited', async () => {
  const success = await evaluate([run]);
  assert.equal(success.state, 'passed');
  assert.equal(success.workflowSha, run.head_sha);
  assert.equal(success.observedAt, step.completed_at);
  for (const fields of [{ display_title: run.display_title.replace('staging', 'production') },
    { head_branch: 'unreviewed' }, { head_repository: { full_name: 'other/repo' } }, { path: '.github/workflows/other.yml' }]) {
    assert.equal((await evaluate([{ ...run, ...fields }])).state, 'unknown');
  }
  assert.equal((await evaluate([run], { ...step, completed_at: new Date(now - 1800001).toISOString() })).state, 'stale');
  assert.equal((await evaluate([run], { ...step, conclusion: 'failure' })).state, 'failed');
  assert.equal((await evaluate([run], { ...step, conclusion: 'skipped' })).state, 'skipped');
  assert.equal((await evaluate([{ ...run, status: 'queued' }, run])).state, 'pending');
  assert.equal((await evaluate([{ ...run, conclusion: 'skipped' }, run])).state, 'skipped');
  assert.equal((await evaluate([run], { ...step, name: 'Another check' })).state, 'unknown');
});
test('development, mode mismatches, and absent build identities never contact the monitor', async () => {
  for (const args of [['development', sha, 'sandbox'], ['staging', null, 'sandbox'], ['production', sha, 'sandbox']]) {
    let calls = 0;
    assert.equal((await readMaintenanceMonitor(...args, async () => { calls++; }, now)).state, 'unknown');
    assert.equal(calls, 0);
  }
});
