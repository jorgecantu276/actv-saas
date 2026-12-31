import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';

const scopeFields = ['provider', 'event_id', 'race_id'];
const rosterFields = [...scopeFields, 'bib', 'registration_id'];
const resultFields = [
  ...scopeFields, 'result_id', 'bib', 'revision', 'status', 'chip_time', 'gun_time',
  'overall_place', 'category_place', 'gender_place',
];
const maxInputBytes = 16 * 1024 * 1024;
const stableId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const bibPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,30}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const statuses = new Set(['finished', 'dns', 'dnf', 'dsq', 'no_time']);

class TimingInputError extends Error {}

function parseCsv(text, fields, source) {
  const token = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(\r\n|\r|\n|,|$)/y;
  const records = [];
  let record = [];
  let offset = 0;
  while (offset < text.length || record.length > 0) {
    token.lastIndex = offset;
    const match = token.exec(text);
    if (!match) throw new TimingInputError(`${source}: malformed CSV at record ${records.length + 1}`);
    const [, quoted, plain, delimiter] = match;
    record.push(quoted === undefined ? plain : quoted.replaceAll('""', '"'));
    offset = token.lastIndex;
    if (delimiter === ',') continue;
    records.push(record);
    record = [];
  }

  const header = records.shift()?.map((column) => column.trim());
  if (!header || header.length !== fields.length || !fields.every((field) => header.includes(field))) {
    throw new TimingInputError(`${source}: expected these columns: ${fields.join(', ')}`);
  }
  return records.flatMap((values, index) => {
    if (values.length === 1 && !values[0].trim()) return [];
    if (values.length !== fields.length) return [{ row: index + 2, values: null }];
    const data = Object.fromEntries(header.map((field, column) => [field, values[column].trim()]));
    return [{ row: index + 2, values: data }];
  });
}

async function loadCsv(path, fields, source) {
  let input;
  try {
    const metadata = await stat(path);
    if (!metadata.isFile() || metadata.size > maxInputBytes) throw new Error();
    input = await readFile(path);
    if (input.length > maxInputBytes) throw new Error();
  } catch {
    throw new TimingInputError(`${source}: expected a readable CSV file up to 16 MiB`);
  }
  let content;
  try {
    content = new TextDecoder('utf-8', { fatal: true }).decode(input);
  } catch {
    throw new TimingInputError(`${source}: expected UTF-8 text`);
  }
  return { rows: parseCsv(content, fields, source), sha256: createHash('sha256').update(input).digest('hex') };
}

function scopedKey(scope, id) {
  return scope && id ? JSON.stringify([...scope, id]) : null;
}

function register(map, key, record) {
  if (key === null) return;
  const records = map.get(key) ?? [];
  records.push(record);
  map.set(key, records);
}

function flagDuplicates(map, reason) {
  for (const records of map.values()) {
    if (records.length > 1) for (const record of records) record.reasons.add(reason);
  }
}

function integer(value) {
  const number = Number(value);
  return /^[1-9]\d{0,9}$/.test(value) && number <= 2_147_483_647 ? number : null;
}

function duration(value) {
  const parts = /^(\d{2}):([0-5]\d):([0-5]\d)(?:\.(\d{3}))?$/.exec(value);
  if (!parts) return null;
  const [, hours, minutes, seconds, milliseconds = '0'] = parts;
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(milliseconds);
}

function prepareRecords(rows, source) {
  const bibs = new Map();
  const identifiers = new Map();
  const isRoster = source === 'roster';
  const records = rows.map(({ row, values }) => {
    const reasons = new Set();
    const record = { row, values, reasons };
    if (!values) {
      reasons.add('invalid_column_count');
      return record;
    }
    const eventScope = scopeFields.map((field) => values[field]);
    const scope = eventScope.every((id) => stableId.test(id)) ? eventScope : null;
    if (!scope) reasons.add('invalid_event_scope');
    if (!bibPattern.test(values.bib)) reasons.add('invalid_bib');
    record.bibKey = scopedKey(scope, values.bib);
    register(bibs, record.bibKey, record);

    if (isRoster) {
      values.registration_id = values.registration_id.toLowerCase();
      if (!uuidPattern.test(values.registration_id)) reasons.add('invalid_registration_id');
      register(identifiers, scopedKey(scope, values.registration_id), record);
      return record;
    }

    if (!stableId.test(values.result_id)) reasons.add('invalid_result_id');
    register(identifiers, scopedKey(scope, values.result_id), record);
    const revision = integer(values.revision);
    if (revision === null) reasons.add('invalid_revision');
    if (!statuses.has(values.status)) reasons.add('invalid_status');
    const chipMs = duration(values.chip_time);
    const gunMs = duration(values.gun_time);
    if (values.chip_time && chipMs === null) reasons.add('invalid_chip_time');
    if (values.gun_time && gunMs === null) reasons.add('invalid_gun_time');
    if (values.status === 'finished' && !(chipMs > 0 || gunMs > 0)) reasons.add('missing_finish_time');

    record.candidate = {
      provider: values.provider,
      external_event_id: values.event_id,
      external_race_id: values.race_id,
      result_id: values.result_id,
      bib: values.bib,
      revision,
      status: values.status,
      chip_ms: chipMs,
      gun_ms: gunMs,
    };
    for (const field of ['overall_place', 'category_place', 'gender_place']) {
      const place = integer(values[field]);
      if (values[field] && place === null) reasons.add('invalid_' + field);
      record.candidate[field] = place;
    }
    return record;
  });
  flagDuplicates(bibs, isRoster ? 'duplicate_roster_bib' : 'duplicate_result_bib');
  flagDuplicates(identifiers, isRoster ? 'duplicate_roster_registration' : 'duplicate_result_id');
  return { records, bibs };
}

function reviewEntry(source, record) {
  return { source, row: record.row, reasons: [...record.reasons] };
}

function compare(results, roster) {
  const rosterData = prepareRecords(roster.rows, 'roster');
  const resultsData = prepareRecords(results.rows, 'results');
  const rosterReview = rosterData.records.filter((record) => record.reasons.size > 0);
  const review = rosterReview.map((record) => reviewEntry('roster', record));
  const matched = [];
  for (const result of resultsData.records) {
    const registrations = rosterData.bibs.get(result.bibKey) ?? [];
    if (result.bibKey) {
      if (!registrations.length) result.reasons.add('missing_roster_bib');
      else if (registrations.length !== 1 || registrations[0].reasons.size) result.reasons.add('ambiguous_roster_match');
    }
    if (result.reasons.size) review.push(reviewEntry('results', result));
    else matched.push({ ...result.candidate, registration_id: registrations[0].values.registration_id });
  }
  return {
    schema_version: 1,
    source_sha256: results.sha256,
    roster_sha256: roster.sha256,
    summary: {
      results: results.rows.length,
      matched: matched.length,
      review: review.length - rosterReview.length,
      roster_review: rosterReview.length,
    },
    matched,
    review,
  };
}

async function main(args) {
  const [resultPath, rosterPath, outputFlag, outputPath] = args;
  if ((args.length !== 2 && args.length !== 4) || (args.length === 4 && (outputFlag !== '--output' || !outputPath))) {
    throw new TimingInputError('Usage: node scripts/actv-timing-dry-run.mjs RESULTS.csv ROSTER.csv [--output REPORT.json]');
  }
  const [results, roster] = await Promise.all([
    loadCsv(resultPath, resultFields, 'results'),
    loadCsv(rosterPath, rosterFields, 'roster'),
  ]);
  const report = compare(results, roster);
  const json = JSON.stringify(report, null, 2) + '\n';
  if (outputPath) {
    try {
      await writeFile(outputPath, json, { flag: 'wx', mode: 0o600 });
    } catch {
      throw new TimingInputError('output: could not create a new report file');
    }
  } else {
    process.stdout.write(json);
  }
  if (report.review.length) process.exitCode = 2;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write((error instanceof TimingInputError ? error.message : 'Timing validation failed') + '\n');
  process.exitCode = 1;
}
