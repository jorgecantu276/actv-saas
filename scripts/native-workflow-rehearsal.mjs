// Reproducible SQL/Edge rehearsal when the full Supabase Docker stack is unavailable.
// The only database target is a newly initialized, owned, loopback PostgreSQL cluster.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runId = randomUUID();
const evidenceDirectory = join(root, '.verification', 'native-workflows', runId);
mkdirSync(evidenceDirectory, { recursive: true });
const tempRoot = realpathSync(tmpdir());
const owned = mkdtempSync(join(tempRoot, 'actv-native-rehearsal-'));
const cluster = join(owned, 'cluster');
const marker = join(owned, '.actv-native-owner');
writeFileSync(marker, runId, { flag: 'wx' });
const binDirectory = process.env.ACTV_NATIVE_POSTGRES_BIN ||
  (process.platform === 'win32' && existsSync('C:/Program Files/PostgreSQL/18/bin') ? 'C:/Program Files/PostgreSQL/18/bin' : '');
const executable = name => binDirectory ? join(binDirectory, name + (process.platform === 'win32' ? '.exe' : '')) : name;
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(?:ACTV_|SUPABASE_|NEXT_PUBLIC_|STRIPE_|MERCADO_?PAGO_|HOSTINGER_|PG[A-Z])/i.test(key)));
Object.assign(environment, { NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-placeholder', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-placeholder',
  ACTV_STRIPE_MODE: 'test', NEXT_TELEMETRY_DISABLED: '1' });

const fileDigest = path => ({ path, sha256: createHash('sha256').update(readFileSync(join(root, path))).digest('hex') });
const filesIn = path => readdirSync(join(root, path), { withFileTypes: true }).flatMap(entry => {
  const child = `${path}/${entry.name}`;
  return entry.isDirectory() ? filesIn(child) : [child];
});
const inputDigests = () => [
  'scripts/native-workflow-rehearsal.mjs','scripts/verification/transaction-queue.mjs','scripts/releases/staging-backend.mjs','ops/source-candidate.json','package.json','package-lock.json',
  'tests/payments/ownership-edge.ts','tests/payments/ownership-matrix.mjs','tests/payments/simultaneous-races.mjs','tests/payments/staging-base.sql','tests/payments/recovery-monitor.sql','tests/payments/registration-totals.sql','tests/payments/staging-payments.mjs','tests/portals/portal-contracts.mjs','tests/payments/staging-edge.ts',
  ...filesIn('supabase/migrations'), ...filesIn('supabase/functions'), ...filesIn('tests/staging'),
  ...filesIn('ops/legacy-containment'),
].sort().map(fileDigest);
const evidence = { format: 'actv-native-sql-rehearsal-v1', scope: 'native_postgresql_synthetic_only',
  productionQualified: false, startedAt: new Date().toISOString(), phases: [], inputs: inputDigests() };

function run(phase, command, args, { input, timeout = 120000, extraEnvironment = {}, detachedOutput = false } = {}) {
  const item = { name: phase, startedAt: new Date().toISOString(), status: 'running' };
  evidence.phases.push(item);
  const child = spawnSync(command, args, { cwd: root, env: { ...environment, ...extraEnvironment }, input,
    encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024,
    ...(detachedOutput ? { stdio: 'ignore' } : {}) });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  writeFileSync(join(evidenceDirectory, `${phase}.log`), output);
  item.finishedAt = new Date().toISOString();
  item.status = child.status === 0 && !child.error ? 'passed' : 'failed';
  console.log(`[native] ${phase}: ${item.status}`);
  if (item.status !== 'passed') throw Error(`${phase} failed; see its local synthetic log`);
  return child.stdout?.trim() ?? '';
}

async function availablePort() {
  const server = createServer();
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  const port = server.address().port;
  await new Promise(done => server.close(done));
  return port;
}

let started = false;
try {
  evidence.sourceSha = run('source-sha', 'git', ['rev-parse','HEAD']);
  evidence.dirtySource = Boolean(run('source-state', 'git', ['status','--porcelain']));
  evidence.postgresVersion = run('postgres-version', executable('postgres'), ['--version']);
  run('init-cluster', executable('initdb'), ['-D',cluster,'-A','trust','-U','postgres','--no-locale','-E','UTF8']);
  const port = await availablePort();
  run('start-cluster', executable('pg_ctl'), ['start','-D',cluster,'-l',join(owned,'postgres.log'),'-o',`-h 127.0.0.1 -p ${port} -c max_wal_size=96MB -c min_wal_size=32MB`,'-w'], { detachedOutput: true });
  started = true;
  const connection = ['-h','127.0.0.1','-p',String(port),'-U','postgres','-w'];
  const databaseUrl = `postgresql://postgres@127.0.0.1:${port}/actv_payment_staging`;
  const psql = (phase, database, args, options) => run(phase, executable('psql'), ['-X','-q','-v','ON_ERROR_STOP=1',...connection,'-d',database,...args],options);
  const createDatabase = name => run(`create-${name}`, executable('createdb'), [...connection,name]);
  // Each fixture is a database inside the newly initialized loopback cluster.
  // Release its data before building the next independent fixture.
  const dropDatabase = name => {
    run(`drop-${name}`, executable('dropdb'), [...connection,name]);
    psql(`checkpoint-${name}`,'postgres',['-c','CHECKPOINT']);
  };
  const manifest = JSON.parse(readFileSync(join(root,'ops/source-candidate.json'),'utf8'));

  createDatabase('actv_payment_staging');
  const stagingEnv = { ACTV_STAGING_DB: databaseUrl };
  run('financial-sql', process.execPath, ['tests/payments/staging-payments.mjs', ...process.argv.slice(2).filter(x=>['--scale','--isolate-scans','--fifo'].includes(x))], { extraEnvironment: stagingEnv, timeout: process.argv.includes('--scale') ? 900000 : 240000 });
  run('portal-contracts', process.execPath, ['tests/portals/portal-contracts.mjs'], { extraEnvironment: stagingEnv });
  run('edge-postgres', process.execPath, ['node_modules/deno/bin.cjs','run','--allow-env',`--allow-net=127.0.0.1:${port}`,
    '--config','supabase/functions/deno.json','tests/payments/staging-edge.ts'], { extraEnvironment: stagingEnv, timeout: 240000 });

  // A real logical backup and restore of the synthetic payment ledger. Do
  // not retain the dump or use any production data. The Storage API byte
  // recovery is a separate local full-stack contract.
  // Discover application relations from the fixture rather than maintaining a
  // brittle list that silently excludes tables added by later migrations.
  const restoreRelationsSql = `select coalesce(jsonb_agg(jsonb_build_object(
    'identifier',format('%I.%I',n.nspname,c.relname),'kind',c.relkind)
    order by n.nspname,c.relname),'[]'::jsonb)
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('auth','public','storage','actv_payments','actv_release')
      and c.relkind in ('r','p','S') and not c.relispartition;`;
  const literal = value => "'" + value.replaceAll("'", "''") + "'";
  const fingerprint = (phase,database) => {
    const relations = JSON.parse(psql(`${phase}-relations`,database,['-At','-c',restoreRelationsSql]));
    const tableExpressions = relations.filter(({kind}) => kind !== 'S').map(({identifier}) =>
      `${literal(identifier)},(select jsonb_build_object('count',count(*),`+
      `'hash',md5(coalesce(string_agg(to_jsonb(t)::text,chr(10) order by to_jsonb(t)::text),''))) from ${identifier} t)`);
    const sequenceExpressions = relations.filter(({kind}) => kind === 'S').map(({identifier}) =>
      `${literal(identifier)},(select jsonb_build_object('lastValue',last_value,'isCalled',is_called) from ${identifier})`);
    // jsonb_build_object has a fixed argument limit; merge per-relation objects
    // so growing the schema does not eventually break the restore rehearsal.
    const objectExpression = (expressions) => expressions.length ? expressions.map(expression =>
      `jsonb_build_object(${expression})`).join('||') : "'{}'::jsonb";
    const query = `select jsonb_build_object('tables',${objectExpression(tableExpressions)},`+
      `'sequences',${objectExpression(sequenceExpressions)})`;
    return JSON.parse(psql(phase,database,['-At','-c',query]));
  };
  const receiptSql = `select set_config('request.jwt.claim.sub',(select user_id::text from actv_payments.staff where role='manager' and all_events order by user_id limit 1),false);
    select jsonb_build_object('count',count(*),'hash',md5(coalesce(string_agg(
      public.actv_sale_receipt(p_order_id=>o.id)::text,chr(10) order by o.id),'')))
    from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
    where o.state in ('issued','review','voided') and c.amount=o.amount and c.currency=o.currency
      and (select count(*) from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
        where i.order_id=o.id and r.folio_asignado is not null)=o.item_count;`;
  const receiptFingerprint = (phase,database) => {
    // Two 10k loads. Rebuild and hash every eligible receipt on both sides of the restore.
    const options = process.argv.includes('--scale') ? { timeout: 600000 } : {};
    // pg_restore may not have populated planner statistics yet.
    if (process.argv.includes('--scale')) psql(phase+'-analyze',database,['-c','analyze']);
    const value = JSON.parse(psql(phase,database,['-At','-c',receiptSql],options).split(/\r?\n/).at(-1));
    if (value.count<1 || !/^[a-f0-9]{32}$/.test(value.hash ?? '')) throw Error('Synthetic receipts could not be recovered');
    return value;
  };
  const beforeRestore = fingerprint('backup-ledger-fingerprint','actv_payment_staging');
  const originalReceipt = receiptFingerprint('backup-original-receipt','actv_payment_staging');
  if (beforeRestore.tables['actv_payments.captures'].count<1 || beforeRestore.tables['public.inscripciones'].count<1) throw Error('Empty backup fixture');
  const dumpPath = join(owned,'payment-rehearsal.dump');
  run('backup-database',executable('pg_dump'),[...connection,'-Fc','-f',dumpPath,'actv_payment_staging']);
  const dumpSha256 = createHash('sha256').update(readFileSync(dumpPath)).digest('hex');
  dropDatabase('actv_payment_staging');
  createDatabase('actv_restore_rehearsal');
  run('restore-database',executable('pg_restore'),[...connection,'--exit-on-error','-d','actv_restore_rehearsal',dumpPath]);
  const afterRestore = fingerprint('restored-ledger-fingerprint','actv_restore_rehearsal');
  const restoredReceipt = receiptFingerprint('restored-original-receipt','actv_restore_rehearsal');
  if (JSON.stringify(beforeRestore)!==JSON.stringify(afterRestore) || JSON.stringify(originalReceipt)!==JSON.stringify(restoredReceipt)) throw Error('Restored ledger or original receipt differs');
  psql('restored-access-contract','actv_restore_rehearsal',['-c',`do $$ begin
    assert not has_function_privilege('anon','public.actv_operational_health(boolean)','execute');
    assert has_function_privilege('service_role','public.actv_operational_health(boolean)','execute');
    assert not has_table_privilege('authenticated','actv_payments.public_capture_configuration','update');
  end $$;`]);
  evidence.databaseRestore = { dumpSha256, tableCounts:Object.fromEntries(Object.entries(afterRestore.tables).map(([table,value])=>[table,value.count])),
    matchingLedger:true, matchingOriginalReceipt:true, matchingReceiptCount:restoredReceipt.count,
    matchingSequences:true, sequenceCount:Object.keys(afterRestore.sequences).length, accessChecked:true, scope:'local_synthetic_database_only' };
  dropDatabase('actv_restore_rehearsal');
  psql('platform-role','postgres',['-c','create role supabase_admin nologin']);
  const platformTests = ['platform-access.sql','directory-pages.sql','organizer-participant-scope.sql','community-options.sql','legacy-access-acl.sql','scoped-operational-writes.sql','consistent-operational-exports.sql','quote-inbox.sql','kit-evidence-display.sql','manager-club-delete.sql','pilot-staff-permissions.sql','privacy-policy.sql','legacy-financial-summary.sql','quote-followup.sql','quote-money-integrity.sql','public-capture-boundary.sql','ops-health.sql','online-relays.sql','public-schedule-providers.sql','race-edit-concurrency.sql','online-hold-budget.sql','provider-change-confirmation.sql','pilot-online-cohort.sql','cash-custody.sql','kit-custody-qr.sql'];
  for (const database of ['actv_native_platform','actv_native_retained']) {
    createDatabase(database);
    psql(`${database}-base`,database,['-f','tests/staging/native-platform-base.sql']);
    psql(`${database}-legacy-schema`,database,['-f','tests/staging/legacy-baseline.sql']);
    if (database === 'actv_native_retained') psql('retained-seed',database,['-f','tests/staging/legacy-adoption-seed.sql']);
    for (const migration of manifest.migrations) psql(`${database}-${migration.slice(0,14)}`,database,
      ['-f',`supabase/migrations/${migration}`]);
    psql('enroll-synthetic-capture',database,['-c','update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton']);
    if (database === 'actv_native_retained') psql('retained-invariants',database,['-f','tests/staging/legacy-adoption-verify.sql']);
    else for (const test of platformTests) psql(test.replace('.sql',''),database,['-f',`tests/staging/${test}`]);
    dropDatabase(database);
  }
  // The emergency legacy-compatible proposal has its own database. It is never
  // installed in the forward candidate or any shared environment.
  const containment = 'actv_legacy_containment';
  createDatabase(containment);
  psql('containment-base',containment,['-f','tests/staging/native-platform-base.sql']);
  psql('containment-legacy-schema',containment,['-f','tests/staging/legacy-baseline.sql']);
  psql('legacy-containment',containment,['-f','tests/staging/legacy-containment.sql']);
  run('legacy-action-freeze', process.execPath, ['--test','tests/staging/legacy-action-freeze.test.mjs']);
  dropDatabase(containment);
  if (JSON.stringify(evidence.inputs) !== JSON.stringify(inputDigests())) throw Error('Rehearsal inputs changed during verification');
  evidence.status = 'passed';
} catch (failure) {
  evidence.status = 'failed';
  evidence.failure = failure.message;
  console.error(`[native] ${failure.message}`);
  process.exitCode = 1;
} finally {
  try {
    const status = spawnSync(executable('pg_ctl'), ['status','-D',cluster], { env: environment, encoding: 'utf8', windowsHide: true, timeout:15000 });
    if (started || status.status === 0) run('stop-cluster', executable('pg_ctl'), ['stop','-D',cluster,'-m','fast','-w']);
    else if (existsSync(join(cluster,'PG_VERSION')) && status.status !== 3) throw Error('Native cluster state could not be verified; left for inspection');
    if (existsSync(join(owned,'postgres.log'))) writeFileSync(join(evidenceDirectory,'postgres.log'), readFileSync(join(owned,'postgres.log')));
    const resolved = realpathSync(owned);
    if (dirname(resolved) !== tempRoot || !basename(resolved).startsWith('actv-native-rehearsal-') || readFileSync(marker,'utf8') !== runId)
      throw Error('Owned native fixture path could not be verified; left for inspection');
    rmSync(resolved,{ recursive:true, force:false });
  } catch (failure) {
    evidence.cleanupFailure = failure.message;
    evidence.status = 'failed';
    process.exitCode = 1;
  }
  evidence.finishedAt = new Date().toISOString();
  writeFileSync(join(evidenceDirectory,'evidence.json'), JSON.stringify(evidence,null,2)+'\n');
  console.log(`[native] Evidence: ${evidenceDirectory}`);
}
