import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const cli = fileURLToPath(new URL('../scripts/actv-timing-dry-run.mjs', import.meta.url));
const resultHeader = 'provider,event_id,race_id,result_id,bib,revision,status,chip_time,gun_time,overall_place,category_place,gender_place';
const rosterHeader = 'provider,event_id,race_id,bib,registration_id';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const race5k = 'fixture,76,5k';
const race10k = 'fixture,76,10k';

function files(t, results, roster) {
  const dir = mkdtempSync(join(tmpdir(), 'actv-timing-'));
  const resultFile = join(dir, 'results.csv');
  const rosterFile = join(dir, 'roster.csv');
  const reportFile = join(dir, 'report.json');
  t.after(() => {
    for (const path of [resultFile, rosterFile, reportFile]) rmSync(path, { force: true });
    rmdirSync(dir);
  });
  writeFileSync(resultFile, results);
  writeFileSync(rosterFile, roster);
  return { resultFile, rosterFile, reportFile };
}

test('matches exact scoped bibs without flattening leading zeros or exposing unexpected values', (t) => {
  const { resultFile, rosterFile, reportFile } = files(t, [
    '\uFEFF' + resultHeader,
    `${race5k},"r-01",001,2,finished,00:19:12.345,00:19:15,1,2,3`,
    `${race10k},r-01,001,1,dnf,,,,,`,
    `${race5k},r-02,2,1,finished,00:19:17,,,,`,
    `${race5k},r-03,003,1,finished,00:19:30,,,,`,
    `${race5k},r-03,004,1,finished,00:20:00,,,,`,
    `${race5k},r-04,004,1,finished,00:60:00,,,,`,
    `${race5k},r-05,005,1,finished,,,,,`,
    `${race5k},r-06,006,1,finished,00:20:04,,,,`,
    `${race5k},r-07,007,1,finished,00:20:04,,,,`,
    `"hidden,name",fixture,discard`,
  ].join('\r\n'), [
    rosterHeader,
    `${race5k},001,${id(1)}`,
    `${race10k},001,${id(2)}`,
    `${race5k},002,${id(3)}`,
    `${race5k},003,${id(4)}`,
    `${race5k},004,${id(5)}`,
    `${race5k},005,${id(6)}`,
    `${race5k},006,${id(7)}`,
    `${race5k},006,${id(8)}`,
    `${race5k},007,${id(9)}`,
    `${race5k},008,${id(9)}`,
    '',
  ].join('\n'));

  const child = spawnSync(process.execPath, [cli, resultFile, rosterFile, '--output', reportFile], { encoding: 'utf8' });
  assert.equal(child.status, 2);
  assert.equal(child.stdout + child.stderr, '');
  const reportText = readFileSync(reportFile, 'utf8');
  assert.doesNotMatch(reportText, /hidden|discard/);
  const report = JSON.parse(reportText);
  assert.deepEqual(report.summary, { results: 10, matched: 2, review: 8, roster_review: 4 });
  assert.match(report.source_sha256, /^[a-f0-9]{64}$/);
  assert.match(report.roster_sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(report.matched[0], {
    provider: 'fixture', external_event_id: '76', external_race_id: '5k', result_id: 'r-01', bib: '001',
    revision: 2, status: 'finished', registration_id: id(1), chip_ms: 1_152_345, gun_ms: 1_155_000,
    overall_place: 1, category_place: 2, gender_place: 3,
  });
  assert.equal(report.matched[1].registration_id, id(2));
  assert.equal(report.matched[1].status, 'dnf');
  assert.equal(report.matched[1].chip_ms, null);
  assert.equal(report.matched[1].overall_place, null);
  const reasons = (source, row) => report.review.find((record) => record.source === source && record.row === row).reasons;
  assert.deepEqual(reasons('results', 4), ['missing_roster_bib']);
  assert.ok(reasons('results', 5).includes('duplicate_result_id'));
  assert.ok(reasons('results', 6).includes('duplicate_result_bib'));
  assert.ok(reasons('results', 7).includes('invalid_chip_time'));
  assert.deepEqual(reasons('results', 8), ['missing_finish_time']);
  assert.deepEqual(reasons('results', 9), ['ambiguous_roster_match']);
  assert.deepEqual(reasons('results', 10), ['ambiguous_roster_match']);
  assert.deepEqual(reasons('results', 11), ['invalid_column_count']);
  assert.deepEqual(reasons('roster', 8), ['duplicate_roster_bib']);
  assert.deepEqual(reasons('roster', 10), ['duplicate_roster_registration']);
  const overwrite = spawnSync(process.execPath, [cli, resultFile, rosterFile, '--output', reportFile], { encoding: 'utf8' });
  assert.equal(overwrite.status, 1);
  assert.equal(readFileSync(reportFile, 'utf8'), reportText);
});

test('produces a clean report for an unambiguous synthetic fixture', (t) => {
  const { resultFile, rosterFile } = files(t,
    `${resultHeader}\n${race5k},r-01,001,1,finished,00:19:00.000,,,,`,
    `${rosterHeader}\n${race5k},001,${id(1)}`);
  const report = JSON.parse(execFileSync(process.execPath, [cli, resultFile, rosterFile], { encoding: 'utf8' }));
  assert.deepEqual(report.summary, { results: 1, matched: 1, review: 0, roster_review: 0 });
});

test('rejects an unterminated quote and unexpected personal-data columns', (t) => {
  const initial = files(t, `${resultHeader}\n${race5k},"unterminated`, rosterHeader);
  const malformed = spawnSync(process.execPath, [cli, initial.resultFile, initial.rosterFile], { encoding: 'utf8' });
  assert.equal(malformed.status, 1);
  assert.equal(malformed.stdout, '');
  assert.match(malformed.stderr, /malformed CSV at record 2/);
  assert.doesNotMatch(malformed.stderr, /unterminated/);

  writeFileSync(initial.resultFile, `${resultHeader},email\n`);
  const extraColumn = spawnSync(process.execPath, [cli, initial.resultFile, initial.rosterFile], { encoding: 'utf8' });
  assert.equal(extraColumn.status, 1);
  assert.match(extraColumn.stderr, /expected these columns/);
  assert.doesNotMatch(extraColumn.stderr, /email/);
});
