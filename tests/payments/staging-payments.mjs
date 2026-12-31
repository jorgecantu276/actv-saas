import { ownershipMatrix } from './ownership-matrix.mjs';
import { transactionQueue } from "../../scripts/verification/transaction-queue.mjs";
import { simultaneousRaces } from './simultaneous-races.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import { migrationTransaction, verifyMigrationLedger } from '../../scripts/releases/staging-backend.mjs';
import { sha256 } from '../../scripts/releases/contract.mjs';

const dbAddress = new URL(process.env.ACTV_STAGING_DB ?? 'postgresql://postgres@127.0.0.1:55432/actv_payment_staging');
if (!['127.0.0.1', 'localhost'].includes(dbAddress.hostname) || dbAddress.pathname !== '/actv_payment_staging') {
  throw new Error('Use an isolated local database named actv_payment_staging.');
}
const db = new pg.Pool({ connectionString: dbAddress.href, max: 32 });
const cashier = randomUUID();
const stripeAccount = 'acct_stagingfixture';
let livePolicyRace;
let liveConsent;
const buyer = {
  nombre: 'Participante',
  apellido: 'Sintético',
  telefono: '8685550100',
  telefono_emergencia: '8685550101',
  talla_playera: 'M',
  package: 1,
};
async function rpc(name, params, identity = 'service_role', pool = db, waitTimes, start = performance.now()) {
  const client = await pool.connect();
  waitTimes?.push(performance.now() - start);
  try {
    await client.query('begin');
    if (identity === 'service_role') {
      await client.query('set local role service_role');
    } else {
      await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claim.sub',$1,true)", [identity]);
    }
    const args = params.map((_, index) => '$' + (index + 1)).join(',');
    const { rows } = await client.query(`select public.${name}(${args}) as value`, params);
    await client.query('commit');
    return rows[0].value;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}
async function event(capacity, organizer = '00000000-0000-4000-8000-000000000ac7') {
  const id = randomUUID();
  await db.query(`insert into eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,
    nombre_precio_2,precio_2,folio_inicial,cupo_maximo) values($1,'Carrera de prueba',current_date+7,'ACTV','5k',
      'Individual',500,'Relevo',350,1,$2)`, [id, capacity]);
  await db.query(`insert into actv_payments.events(event_id,organizer_id,online_enabled,reader_id)
    values($1,$2,true,'tmr_staging')`, [id,organizer]);
  return id;
}
function online(eventId, attempt = randomUUID()) {
  return rpc('actv_create_order', [eventId, attempt, 'online', JSON.stringify([eventId === livePolicyRace ? { ...buyer, consent: liveConsent } : buyer]), null, false, `buyer-${attempt}@example.invalid`]);
}
function id(prefix, n) {
  return prefix + '_staging' + n;
}
async function staffOrder(eventId, channel, athleteId, actor = cashier) {
  return rpc('actv_create_staff_order', [eventId, randomUUID(), channel, JSON.stringify([{ athlete_id: athleteId, package: 1, ...(eventId === livePolicyRace ? { consent: liveConsent } : {}) }]), false], actor);
}
async function athlete() {
  return (await db.query(`insert into atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera)
    values ('Prueba','Caja','8685550100','8685550101','M') returning id`)).rows[0].id;
}
function capture(orderId, n, options = {}) {
  const { account = stripeAccount, mode = false, payment = id('pi', n), amount = 50000, charge = id('ch', n),
    session = id('cs', n), currency = 'mxn' } = options;
  return rpc('actv_confirm_stripe', [orderId, account, mode, payment, amount, currency, session, charge]);
}
function percentile(samples, fraction) {
  return Math.round(samples.sort((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1] * 100) / 100;
}

async function verifyDisputeCustody() {
  // One purchase, five independent kit outcomes. A dispute must never
  // duplicate capacity or erase the original financial/registration history.
  const familyRace = await event(5);
  const family = await rpc('actv_create_order', [familyRace,randomUUID(),'online',
    JSON.stringify(Array.from({length:5},(_,i)=>({...buyer,nombre:'Runner '+i}))),null,false,'family@example.invalid']);
  await rpc('actv_attach_provider',[family.order_id,stripeAccount,false,id('cs','family'),null]);
  const original = await capture(family.order_id,'family',{amount:250000});
  const members = original.registrations.map(row=>row.id);
  assert.equal(members.length,5);
  const status = () => rpc('actv_order_status',[family.order_id,family.status_token,null]);
  const used = async () => (await db.query('select actv_payments.used($1)::int n',[familyRace])).rows[0].n;
  const dispute = state => rpc('actv_record_adjustment',[stripeAccount,false,'dp_family','dispute',
    id('pi','family'),250000,'mxn',state]);
  await dispute('needs_response');
  assert.deepEqual((await status()).registrations,original.registrations);
  assert.equal(await used(),5);
  await db.query('update public.inscripciones set kit_entregado=true where id=any($1)',[members.slice(0,2)]);
  for (const role of ['anon','authenticated','service_role']) {
    const access = await db.query(`select
      has_table_privilege($1,'actv_payments.chargeback_entries','SELECT,INSERT,UPDATE,DELETE') or
      has_table_privilege($1,'actv_payments.kit_roster_custody','SELECT,INSERT,UPDATE,DELETE') or
      has_function_privilege($1,'actv_payments.assign_kit_roster(uuid,uuid,uuid,uuid,uuid)','EXECUTE') or
      has_function_privilege($1,'actv_payments.return_kit_roster(uuid,uuid,uuid,uuid,uuid,boolean)','EXECUTE')
      as exposed`,[role]);
    assert.equal(access.rows[0].exposed,false);
  }
  const station = randomUUID(), roster = randomUUID();
  const assign = (reg,device=station,actor=cashier) => db.query(
    'select actv_payments.assign_kit_roster($1,$2,$3,$4,$5)',[familyRace,reg,device,roster,actor]);
  const acknowledge = (reg,delivered,device=station) => db.query(
    'select actv_payments.return_kit_roster($1,$2,$3,$4,$5,$6)',[familyRace,reg,device,roster,cashier,delivered]);
  await assert.rejects(assign(members[2],station,randomUUID()),{code:'42501'});
  await assign(members[2]);
  await assign(members[2]);
  await assert.rejects(assign(members[2],randomUUID()),{code:'23514'});
  await assert.rejects(db.query('update public.inscripciones set kit_entregado=true where id=$1',[members[2]]),{code:'23514'});
  await Promise.all([dispute('lost'),dispute('lost')]);
  assert.equal(await used(),3);
  await assert.rejects(acknowledge(members[2],false,randomUUID()),{code:'P0002'});
  await assert.rejects(assign(members[3]),{code:'23514'});
  assert.equal(await used(),3);
  await Promise.all([acknowledge(members[2],false),acknowledge(members[2],false),dispute('lost')]);
  await assert.rejects(acknowledge(members[2],true),{code:'23514'});
  await dispute('needs_response');
  assert.equal(await used(),2);
  assert.deepEqual((await status()).registrations,original.registrations.slice(0,2));
  assert.deepEqual((await db.query(`select outcome,count(*)::int n from actv_payments.chargeback_entries
    where order_id=$1 group by outcome order by outcome`,[family.order_id])).rows,
    [{outcome:'delivered',n:2},{outcome:'released',n:3}]);
  const guest = await rpc('actv_guest_checkout_status',[family.order_id,family.status_token,false]);
  assert.deepEqual(guest.guest.participants.map(row=>row.folio),original.registrations.slice(0,2).map(row=>row.folio_asignado));
  await assert.rejects(rpc('actv_guest_checkout_status',[family.order_id,randomUUID(),false]),{code:'42501'});
  const resales = await Promise.allSettled(Array.from({length:6},()=>online(familyRace)));
  assert.equal(resales.filter(x=>x.status==='fulfilled').length,3);
  assert.equal(await used(),5);

  // Amount alone cannot map a partial loss to one of two identical entries.
  const partialRace = await event(2);
  const partial = await rpc('actv_create_order',[partialRace,randomUUID(),'online',
    JSON.stringify([buyer,{...buyer,nombre:'Otra'}]),null,false,'partial@example.invalid']);
  await rpc('actv_attach_provider',[partial.order_id,stripeAccount,false,id('cs','partloss'),null]);
  await capture(partial.order_id,'partloss',{amount:100000});
  await rpc('actv_record_adjustment',[stripeAccount,false,'dp_partloss','dispute',id('pi','partloss'),50000,'mxn','lost']);
  const partialStatus = await rpc('actv_order_status',[partial.order_id,partial.status_token,null]);
  assert.equal(partialStatus.state,'review');
  assert.equal((await db.query('select actv_payments.used($1)::int n',[partialRace])).rows[0].n,2);
  assert.equal((await db.query('select 1 from actv_payments.chargeback_entries where order_id=$1',[partial.order_id])).rowCount,0);

  const offlineRace = await event(1);
  const offline = await online(offlineRace);
  await rpc('actv_attach_provider',[offline.order_id,stripeAccount,false,id('cs','offlinekit'),null]);
  const offlinePaid = await capture(offline.order_id,'offlinekit');
  const custody = [offlineRace,offlinePaid.registrations[0].id,station,randomUUID(),cashier];
  await db.query('select actv_payments.assign_kit_roster($1,$2,$3,$4,$5)',custody);
  await rpc('actv_record_adjustment',[stripeAccount,false,'dp_offlinekit','dispute',id('pi','offlinekit'),50000,'mxn','lost']);
  await db.query('select actv_payments.return_kit_roster($1,$2,$3,$4,$5,true)',custody);
  assert.deepEqual((await db.query(`select kit_entregado,actv_eligible,actv_payments.used(evento_id)::int n
    from public.inscripciones where id=$1`,[custody[1]])).rows,[{kit_entregado:true,actv_eligible:true,n:1}]);
  console.log('[disputes] family, offline custody, replay, competing reservations and delivery preserved');
}

async function checkWorkerHealth() {
  const sample = async () => {
    await db.query('select actv_payments.observe_payment_health(false,true)');
    return (await db.query('select signals,metrics from actv_payments.health_samples where not live_mode order by observed_minute desc limit 1')).rows[0];
  };
  assert.deepEqual((await sample()).signals, []);
  await db.query(`insert into actv_payments.worker_health (live_mode,worker,enabled_at) values
    (false,'stripe_reconciliation',now()-interval '6 minutes'),
    (false,'kit_evidence_cleanup',now()-interval '27 hours'),
    (false,'mercadopago_reconciliation',now()-interval '6 minutes'),
    (true,'stripe_reconciliation',now()-interval '6 minutes')`);
  await assert.rejects(rpc('actv_record_worker_health', [false, 'stripe_reconciliation', true], cashier),
    { code: '42501' });
  const previous = await sample();
  assert.deepEqual(previous.signals, ['kit_evidence_cleanup_stale', 'mercadopago_reconciliation_stale', 'stripe_reconciliation_stale']);
  assert.equal(previous.metrics.workers.kit_evidence_cleanup.last_succeeded_at, null);
  await rpc('actv_record_worker_health', [false, 'kit_evidence_cleanup', true]);
  await rpc('actv_record_worker_health', [false, 'mercadopago_reconciliation', false]);
  assert.ok((await sample()).signals.includes('mercadopago_reconciliation_failed'));
  await rpc('actv_record_worker_health', [false, 'mercadopago_reconciliation', true]);
  await rpc('actv_record_worker_health', [false, 'stripe_reconciliation', false]);
  assert.deepEqual((await sample()).signals, ['stripe_reconciliation_stale', 'stripe_reconciliation_failed']);
  await rpc('actv_record_worker_health', [false, 'stripe_reconciliation', true]);
  const recovered = await sample();
  assert.deepEqual(recovered.signals, []);
  assert.ok(recovered.metrics.workers.stripe_reconciliation.last_succeeded_at);
  assert.equal((await db.query(`select count(*)::int as count from actv_payments.health_incidents
    where not live_mode and delivery_state='pending' and cardinality(signals)=0`)).rows[0].count, 1);
  assert.equal((await db.query(`select last_succeeded_at from actv_payments.worker_health
    where live_mode and worker='stripe_reconciliation'`)).rows[0].last_succeeded_at, null);
  await db.query('truncate actv_payments.health_incidents,actv_payments.health_samples,actv_payments.worker_health');
}

try {
  const started = performance.now();
  await db.query(await readFile(new URL('./staging-base.sql', import.meta.url), 'utf8'));
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  for (const path of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
    await db.query(await readFile(new URL(path, migrations), 'utf8'));
  }
  await db.query('update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton');
  await checkWorkerHealth();
  // The candidate installs paused. Only this owned synthetic workload opens it.
  assert.equal((await db.query('select paused from actv_payments.sales_control')).rows[0].paused, true);
  await db.query('update actv_payments.sales_control set paused=false');
  await db.query("insert into perfiles(id,email,rol,eventos_asignados) values($1,'cashier@example.invalid','Administrador','{}')", [cashier]);
  await db.query("insert into actv_payments.staff(user_id,role,all_events) values($1,'manager',true)", [cashier]);
  await db.query("insert into actv_payments.accounts values('00000000-0000-4000-8000-000000000ac7',false,$1,true)", [stripeAccount]);
  await db.query(await readFile(new URL('./recovery-monitor.sql', import.meta.url), 'utf8'));
  console.log('[recovery-monitor] 7 signals -> healthy, 18 unmatched held until rejection, 3 late refunds, no extra folios');
  const race = await event(1500);
  const smallerRace = await event(6);
  await db.query('update actv_payments.events set sandbox_fee_per_folio=1500 where event_id=$1', [smallerRace]);
  const raceCatalog = await rpc('actv_catalog', [race, null]);
  assert.equal(raceCatalog.packages[0].amount, 50000);

  const elementsRace = await event(4);
  const elementsRequest = randomUUID();
  const reserve = (request) => rpc('actv_reserve_stripe_elements',
    [elementsRace, request, JSON.stringify([buyer]), 'elements@example.invalid', false]);
  const elementsOrder = await reserve(elementsRequest);
  const elementsId = elementsOrder.order_id;
  const elementsIntent = id('pi', 'elements');
  assert.equal(elementsOrder.stripe_elements, true);
  assert.deepEqual(await reserve(elementsRequest), elementsOrder);
  assert.deepEqual(await rpc('actv_recover_stripe_elements', [elementsRequest, elementsRace, false]), elementsOrder);
  assert.equal(await rpc('actv_recover_stripe_elements', [elementsRequest, smallerRace, false]), null);
  await assert.rejects(rpc('actv_recover_stripe_elements', [elementsRequest, elementsRace, false], cashier), /permission denied/);
  await assert.rejects(rpc('actv_authorize_provider_attempt', [elementsId, 'checkout', 'canonical']), /incompatible/);
  assert.equal(await rpc('actv_authorize_provider_attempt', [elementsId, 'online_intent', 'canonical']), true);
  await assert.rejects(capture(elementsId, 'elements', { session: null }), /no coincide/);
  assert.equal((await rpc('actv_attach_stripe_elements', [elementsId, stripeAccount, false, elementsIntent]))
    .provider_payment_id, elementsIntent);
  const unaffected = await rpc('actv_close_stripe_elements', [elementsId, stripeAccount, false, null]);
  assert.equal(unaffected.state, 'pending');
  // A forward migration waiting for a legacy writer must roll back its earlier
  // work and ledger entry. Preserve an accepted original order throughout the
  // failure, apply the same migration after reconciliation, then settle while
  // sales remain paused. No provider network, only synthetic proof.
  await db.query('update actv_payments.sales_control set paused=true');
  await db.query(`create schema actv_release;
    create table actv_release.migrations(path text primary key,sha256 text not null);`);
  const migrationSql = `begin;
    create table actv_release.synthetic_prior_step(id integer);
    alter table public.eventos add column synthetic_release_probe boolean;
    commit;`;
  const migrationPath = 'supabase/migrations/synthetic-lock-recovery.sql';
  const expectedLedger = [{path:migrationPath, sha256:sha256(migrationSql)}];
  const transactionSql = migrationTransaction(migrationSql,migrationPath,expectedLedger[0].sha256);
  const blocker = await db.connect();
  const migrationClient = await db.connect();
  const lockStart = performance.now();
  try {
    await blocker.query('begin');
    await blocker.query('select id from public.eventos where id=$1 for update',[elementsRace]);
    await assert.rejects(migrationClient.query(transactionSql),error=>error.code==='55P03');
    await migrationClient.query('rollback');
    const failed = (await migrationClient.query(`select to_regclass('actv_release.synthetic_prior_step') is null as rolled_back,
      (select count(*)::int from actv_release.migrations) as applied`)).rows[0];
    assert.deepEqual(failed,{rolled_back:true,applied:0});
  } finally {
    await blocker.query('rollback');
    await migrationClient.query('rollback');
    blocker.release();
    migrationClient.release();
  }
  const lockWaitMs = Number((performance.now()-lockStart).toFixed(2));
  assert.equal((await rpc('actv_recover_stripe_elements',[elementsRequest,elementsRace,false])).order_id,elementsId);
  await assert.rejects(rpc('actv_reserve_stripe_elements',[elementsRace,randomUUID(),JSON.stringify([buyer]),'blocked-during-release@example.invalid',false]),/Ventas pausadas/i);
  await db.query(transactionSql);
  verifyMigrationLedger(expectedLedger,(await db.query('select path,sha256 from actv_release.migrations order by path')).rows);
  const captured = await capture(elementsId, 'elements', { session: null });
  assert.equal(captured.state, 'issued');
  assert.equal(captured.registrations.length, 1);
  assert.deepEqual(await capture(elementsId, 'elements', { session: null }), captured);
  await db.query(`alter table public.eventos drop column synthetic_release_probe;
    drop table actv_release.synthetic_prior_step,actv_release.migrations;
    drop schema actv_release;`);
  await db.query('update actv_payments.sales_control set paused=false');
  console.log(JSON.stringify({ migrationConflict:'lock_timeout_55P03',lockWaitMs,atomicLedger:true,originalOrderIssuedWhilePaused:true }));
  const canceledElements = await reserve(randomUUID());
  await rpc('actv_close_stripe_elements', [canceledElements.order_id, stripeAccount, false, null]);
  const lateAttach = await rpc('actv_attach_stripe_elements', [canceledElements.order_id, stripeAccount, false, id('pi', 'lateElements')]);
  assert.equal(lateAttach.state, 'closed');
  assert.equal(lateAttach.provider_payment_id, null);

  const lateOrder = await reserve(randomUUID());
  const lateId = lateOrder.order_id;
  const lateIntent = id('pi', 'capturedafterclose');
  await rpc('actv_attach_stripe_elements', [lateId, stripeAccount, false, lateIntent]);
  await rpc('actv_close_stripe_elements', [lateId, stripeAccount, false, lateIntent]);
  const lateCapture = () => capture(lateId, 'capturedafterclose', { session: null });
  const lateCaptureResult = await lateCapture();
  assert.equal(lateCaptureResult.state, 'review');
  assert.deepEqual(lateCaptureResult.registrations, []);
  assert.deepEqual(await lateCapture(), lateCaptureResult);
  assert.equal((await db.query('select count(*)::int as total from actv_payments.captures where order_id=$1',
    [lateId])).rows[0].total, 1);

  // Use local fixture accounts to exercise both modes without a live Stripe call.
  const liveRace = await event(12);
  // The synthetic live-mode checks use a synthetic, explicitly published policy.
  await db.query("insert into auth.users(id,email) values($1,'cashier@example.invalid')",[cashier]);
  await rpc('actv_save_privacy_policy',[0,'publish','Responsable sintético','Domicilio sintético','privacy@example.invalid','Texto sintético para comprobación financiera local.','Fixture de pruebas aisladas'],cashier);
  livePolicyRace = liveRace;
  await db.query("insert into actv_payments.accounts values('00000000-0000-4000-8000-000000000ac7',true,'acct_livefixture',true)");
  await db.query('update actv_payments.events set live_mode=true,online_enabled=false,reader_id=null where event_id=$1', [liveRace]);
  await db.query('update eventos set precio_1=350, precio_2=15 where id=$1', [liveRace]);
  const effective = await rpc('actv_registration_policy',[liveRace],cashier);
  liveConsent = {policy_revision:effective.revision,notice_version:effective.notice_version,notice_accepted:true};
  const reviewFee = async enabled => {
    await db.query('update actv_payments.events set online_enabled=false,reader_id=null where event_id=$1',[liveRace]);
    const {edit_revision} = await rpc('actv_operations_event',[liveRace],cashier);
    await rpc('actv_review_commission',[liveRace,edit_revision,enabled,'Synthetic fee review'],cashier);
    await db.query("update actv_payments.events set online_enabled=true,reader_id='tmr_staging' where event_id=$1",[liveRace]);
  };
  await assert.rejects(db.query('update actv_payments.events set online_enabled=true where event_id=$1',[liveRace]), /comisión/);
  await reviewFee(false);
  const beforeCommissionRequest = randomUUID();
  const beforeCommission = await online(liveRace, beforeCommissionRequest);
  assert.equal(beforeCommission.application_fee_amount, 0);
  await assert.rejects(db.query('update actv_payments.events set live_commission_enabled=true where event_id=$1',
    [smallerRace]), /actv_live_commission_requires_live_event/);

  await reviewFee(true);
  assert.equal((await online(liveRace, beforeCommissionRequest)).application_fee_amount, 0);
  const liveSingleRequest = randomUUID();
  const liveSingle = await online(liveRace, liveSingleRequest);
  assert.equal(liveSingle.amount, 35000);
  assert.equal(liveSingle.application_fee_amount, 1500);
  const liveDouble = await rpc('actv_create_order', [liveRace, randomUUID(), 'online',
    JSON.stringify([{ ...buyer, consent: liveConsent }, { ...buyer, nombre: 'Segundo', consent: liveConsent }]), null, false, 'buyer@example.invalid', true]);
  assert.equal(liveDouble.amount, 70000);
  assert.equal(liveDouble.application_fee_amount, 3000);
  const liveCatalog = await rpc('actv_catalog', [liveRace, null]);
  assert.deepEqual(liveCatalog.packages.map(option => option.id), [1]);
  assert.equal(liveCatalog.registration_policy.notice_version,liveConsent.notice_version);
  await assert.rejects(rpc('actv_create_order', [liveRace, randomUUID(), 'online',
    JSON.stringify([{ ...buyer, consent: liveConsent }, { ...buyer, package: 2, consent: liveConsent }]), null, false, 'commission-low@example.invalid', true]), /mayor que la comisión/);
  assert.equal((await staffOrder(liveRace, 'terminal', await athlete())).application_fee_amount, 1500);
  const liveCash = await rpc('actv_create_staff_order', [liveRace, randomUUID(), 'cash',
    JSON.stringify([{ athlete_id: await athlete(), package: 2, consent: liveConsent }]), false], cashier);
  assert.equal(liveCash.amount, 1500);
  assert.equal(liveCash.application_fee_amount, 0);
  await assert.rejects(db.query('update actv_payments.orders set application_fee_amount=-1 where id=$1', [liveSingle.order_id]),
    /actv_order_application_fee_valid/);
  await reviewFee(false);
  assert.equal((await online(liveRace, liveSingleRequest)).application_fee_amount, 1500);
  assert.equal((await online(liveRace)).application_fee_amount, 0);

  const staffAthlete = await athlete();
  const stock = await staffOrder(smallerRace, 'cash', staffAthlete);
  assert.equal(stock.application_fee_amount, 0);
  const fakeStaff = randomUUID();
  await db.query("insert into perfiles(id,email,rol,eventos_asignados) values($1,'outsider@example.invalid','Administrador','{}')", [fakeStaff]);
  assert.equal(await rpc('actv_is_payment_manager', [], fakeStaff), false);
  await assert.rejects(staffOrder(smallerRace, 'terminal', staffAthlete), /Atleta ya inscrito/);
  await assert.rejects(rpc('actv_confirm_cash', [stock.order_id, randomUUID(), 50000], cashier));
  const shift = await rpc('actv_open_shift', [10000], cashier);
  await assert.rejects(rpc('actv_confirm_cash', [stock.order_id, shift.id, 49999], cashier), /insuficiente/);
  await assert.rejects(rpc('actv_confirm_cash', [stock.order_id, shift.id, 60000], cashier), /Prepara la recepción/);
  await rpc('actv_prepare_cash_tender', [stock.order_id, shift.id, 60000], cashier);
  const cash = await rpc('actv_confirm_cash', [stock.order_id, shift.id, 60000], cashier);
  assert.equal(cash.state, 'issued');
  assert.equal(cash.registrations.length, 1);
  assert.deepEqual(await rpc('actv_confirm_cash', [stock.order_id, shift.id, 60000], cashier), cash);
  await assert.rejects(rpc('actv_confirm_cash', [stock.order_id, shift.id, 61000], cashier), /otros datos/);
  const sessionClose = await rpc('actv_close_shift', [shift.id, 59900], cashier);
  assert.equal(Number(sessionClose.variance), -100);
  assert.equal(Number((await rpc('actv_match_cash_deposit', [shift.id,'cash-deposit-fixture',49900], cashier)).deposit_variance), 0);

  const terminal = await staffOrder(smallerRace, 'terminal', await athlete());
  assert.equal(terminal.application_fee_amount, 1500);
  await assert.rejects(staffOrder(smallerRace, 'terminal', await athlete()), /actv_one_pending_reader/);
  await assert.rejects(capture(terminal.order_id, 'terminal', { session: null }), /no coincide/);
  await rpc('actv_attach_provider', [terminal.order_id,stripeAccount,false,null,id('pi','terminal')]);
  assert.equal((await capture(terminal.order_id, 'terminal', { session: null })).state, 'issued');
  await assert.rejects(rpc('actv_confirm_stripe',
    [terminal.order_id, stripeAccount, true, id('pi','terminal'), 50000, 'mxn', null, id('ch','terminal')]), /incompatible/);

  const requestId = randomUUID();
  const pending = await online(smallerRace, requestId);
  assert.equal(pending.application_fee_amount, 1500);
  await db.query('update actv_payments.events set sandbox_fee_per_folio=2000 where event_id=$1', [smallerRace]);
  const retried = await online(smallerRace, requestId);
  assert.equal(retried.order_id, pending.order_id);
  assert.equal(retried.application_fee_amount, 1500);
  const multiple = await rpc('actv_create_order', [smallerRace, randomUUID(), 'online',
    JSON.stringify([buyer, { ...buyer, nombre: 'Segundo' }]), null, false, 'buyer@example.invalid']);
  assert.equal(multiple.amount, 100000);
  assert.equal(multiple.application_fee_amount, 4000);
  assert.deepEqual(pending.registrations, []);
  await assert.rejects(rpc('actv_order_status', [pending.order_id, randomUUID(), null]));
  assert.deepEqual((await rpc('actv_order_status', [pending.order_id, pending.status_token, null])).registrations, []);
  await assert.rejects(rpc('actv_create_order', [smallerRace,randomUUID(),'online',
    JSON.stringify([buyer]),null,false,'buyer@example.invalid',true]), /Modo de pago/);
  await assert.rejects(capture(pending.order_id, 'pending'), /no coincide/);
  await rpc('actv_attach_provider', [pending.order_id,stripeAccount,false,id('cs','pending'),null]);
  await assert.rejects(capture(pending.order_id, 'pending', { amount: 49999 }), /no coincide/);
  await assert.rejects(capture(pending.order_id, 'pending', { currency: 'usd' }), /no coincide/);
  await assert.rejects(capture(pending.order_id, 'pending', { session: 'cs_other' }), /no coincide/);
  await rpc('actv_record_adjustment', [stripeAccount,false,'re_prior','refund',id('pi','pending'),50000,'mxn','succeeded']);
  assert.equal((await capture(pending.order_id, 'pending')).state, 'voided');
  assert.deepEqual((await rpc('actv_order_status', [pending.order_id, pending.status_token, null])).registrations, []);
  await rpc('actv_record_adjustment', [stripeAccount,false,'re_prior','refund',id('pi','pending'),50000,'mxn','failed']);
  const restored = await rpc('actv_order_status', [pending.order_id, pending.status_token, null]);
  assert.equal(restored.state, 'issued');
  assert.equal(restored.registrations.length, 1);
  await rpc('actv_record_adjustment', [stripeAccount,false,'re_prior','refund',id('pi','pending'),50000,'mxn','succeeded']);
  assert.deepEqual(await rpc('actv_order_status', [pending.order_id, pending.status_token, null]), restored);
  await rpc('actv_record_settlement', [stripeAccount,false,'po_fixture',47900,'mxn','paid',
    JSON.stringify([{ id:'txn_fixture',source:id('ch','terminal'),amount:50000,fee:2100,net:47900,currency:'mxn' }])]);
  await rpc('actv_match_bank', [stripeAccount,false,'po_fixture','bank-mismatch-fixture',47890], cashier);
  const today = new Date().toISOString().slice(0,10);
  const summary = await rpc('actv_reconciliation', ['2020-01-01','2020-01-01'], cashier);
  assert.deepEqual(summary.channels, []);
  const settlement = (await db.query("select bank_amount-amount as variance from actv_payments.settlements where payout_id='po_fixture'")).rows[0];
  assert.equal(Number(settlement.variance), -10);
  await assert.rejects(rpc('actv_reconciliation', [today,today], fakeStaff), /No autorizado/);
  await assert.rejects(db.query("insert into inscripciones(folio_asignado,monto_pagado) values ('no-payment',1)"), /pago confirmado/);
  const skipped = await staffOrder(smallerRace, 'terminal', await athlete());
  await db.query("update actv_payments.orders set expires_at=now()-interval '1 minute' where id=$1",[skipped.order_id]);
  await rpc('actv_close_unbound_terminals',[false]);
  assert.equal((await rpc('actv_staff_order_status',[skipped.order_id],cashier)).state,'closed');

  let next = 0;
  const responseTimes = [];
  const phases = [];
  const beforeLoad = performance.now();
  await Promise.all(Array.from({ length: 28 }, async () => {
    for (;;) {
      const n = ++next;
      if (n > 1500) return;
      const begin = performance.now();
      const order = await online(race);
      assert.equal(order.state, 'pending');
      assert.deepEqual(order.registrations, []);
      await rpc('actv_attach_provider', [order.order_id,stripeAccount,false,id('cs',n),null]);
      const saved = await rpc('actv_record_stripe_event', [stripeAccount,false,id('evt',n),'checkout.session.completed',id('cs',n),order.order_id]);
      assert.equal(saved.processed, false);
      const confirmedAt = performance.now();
      const paid = await capture(order.order_id,n);
      assert.equal(paid.state,'issued');
      assert.equal(paid.registrations.length,1);
      phases.push(performance.now()-confirmedAt);
      await rpc('actv_finish_stripe_event', [stripeAccount,false,id('evt',n)]);
      if (n % 5 === 0) {
        const replay = await rpc('actv_record_stripe_event', [stripeAccount,false,id('evt',n),'checkout.session.completed',id('cs',n),order.order_id]);
        assert.equal(replay.processed, true);
        assert.deepEqual((await capture(order.order_id,n)).registrations, paid.registrations);
      }
      responseTimes.push(performance.now()-begin);
    }
  }));
  const loadSeconds = (performance.now()-beforeLoad)/1000;
  await assert.rejects(online(race), /Cupo agotado/);
  const snapshot = (await db.query(`select count(*) as registrations,count(distinct r.folio_asignado) as unique_folios,
    count(*) filter (where c.order_id is null or c.amount<>o.amount) as unfunded
    from inscripciones r left join actv_payments.items i on i.id=r.actv_order_item_id
    left join actv_payments.orders o on o.id=i.order_id left join actv_payments.captures c on c.order_id=i.order_id
    where r.evento_id=$1`, [race])).rows[0];
  assert.deepEqual(snapshot, { registrations:'1500',unique_folios:'1500',unfunded:'0' });

  const lastPlace = await event(1);
  const competing = await Promise.allSettled(Array.from({length:20}, () => online(lastPlace)));
  assert.equal(competing.filter(result => result.status==='fulfilled').length, 1);
  const lastOrder = competing.find(result => result.status==='fulfilled').value;
  await rpc('actv_attach_provider', [lastOrder.order_id,stripeAccount,false,id('cs','last'),null]);
  const late = await db.query("update actv_payments.orders set expires_at=now()-interval '1 minute' where id=$1", [lastOrder.order_id]);
  assert.equal(late.rowCount, 1);
  await online(lastPlace);
  assert.equal((await capture(lastOrder.order_id,'last')).state,'review');
  const dbP95 = percentile(phases,0.95);
  const multigatewayRace = await event(10);
  const mpCollector = '555000000';
  const mpPreference = mpCollector + '-actv-staging-one';
  const mpPaymentId = '555000001';
  const mpReversedId = '555000002';
  const mpRequest = randomUUID();
  const mpStart = (requestId) => rpc('actv_create_mercadopago_order', [
    multigatewayRace, requestId, JSON.stringify([buyer]), `buyer-${requestId}@example.invalid`, false,
  ]);
  await assert.rejects(mpStart(mpRequest), /Canal no disponible/);
  await db.query(`insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready)
    values ('00000000-0000-4000-8000-000000000ac7',false,$1,true)`, [mpCollector]);
  await db.query(`update actv_payments.events set mercadopago_enabled=true,sandbox_fee_per_folio=1500
    where event_id=$1`, [multigatewayRace]);
  assert.deepEqual((await rpc('actv_catalog', [multigatewayRace, null])).payment_providers, ['stripe','mercadopago']);
  // Only a verified owner can choose, including on a legacy dual-channel race.
  const owner=randomUUID();
  const organizerId='00000000-0000-4000-8000-000000000ac7';
  await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'owner@example.invalid',now())",[owner]);
  await db.query("insert into perfiles(id,email,rol) values($1,'owner@example.invalid','Sin acceso')",[owner]);
  await db.query("insert into actv_payments.members(organizer_id,user_id,payment_admin) values($1,$2,true)",[organizerId,owner]);
  await rpc('actv_assign_payment_owner',[organizerId,owner,'owner@example.invalid','Synthetic verified owner'],cashier);
  const chooseProvider = async (provider) => {
    const preview = await rpc('actv_preview_organizer_payment_provider',[multigatewayRace,provider],owner);
    return rpc('actv_set_organizer_payment_provider_guarded',[multigatewayRace,provider,preview.provider,preview.affected_races.map(race => race.id)],owner);
  };
  const selected = await chooseProvider('stripe');
  assert.equal(selected.provider,'stripe');
  await db.query('update actv_payments.events set online_enabled=true where event_id=$1',[multigatewayRace]);
  const selectedCatalog = await rpc('actv_catalog',[multigatewayRace,null]);
  assert.deepEqual(selectedCatalog.payment_providers,['stripe']);
  assert.ok(selectedCatalog.registration_policy?.required_fields);
  await assert.rejects(mpStart(randomUUID()), /otro proveedor|Canal no disponible/);
  await assert.rejects(rpc('actv_set_organizer_payment_provider',[multigatewayRace,'mercadopago'],randomUUID()), /autorizado/);
  await assert.rejects(rpc('actv_set_organizer_payment_provider',[multigatewayRace,'cash'],owner));
  assert.equal((await chooseProvider('mercadopago')).provider,'mercadopago');
  assert.equal((await rpc('actv_catalog',[multigatewayRace,null]))?.payment_providers ?? null,null);
  await assert.rejects(online(multigatewayRace), /otro proveedor|Canal no disponible/);
  const browserHash = 'd'.repeat(64);
  const oauthHash = 'a'.repeat(64), encryptedVerifier = 'ciphertext-fixture-'.repeat(4);
  await assert.rejects(rpc('actv_mp_oauth_begin',[owner,multigatewayRace,false,oauthHash,browserHash,encryptedVerifier],owner), /permission denied/);
  await assert.rejects(rpc('actv_mp_oauth_begin',[randomUUID(),multigatewayRace,false,oauthHash,browserHash,encryptedVerifier]), /autorizado/);
  await rpc('actv_mp_oauth_begin',[owner,multigatewayRace,false,oauthHash,browserHash,encryptedVerifier]);
  assert.equal(await rpc('actv_mp_oauth_consume',[oauthHash,'f'.repeat(64),false]),null);
  assert.equal(await rpc('actv_mp_oauth_consume',[oauthHash,browserHash,true]),null);
  const consumed = await Promise.all(Array.from({length:8},()=>rpc('actv_mp_oauth_consume',[oauthHash,browserHash,false])));
  assert.equal(consumed.filter(Boolean).length,1);
  assert.equal(consumed.find(Boolean).organizer_id,'00000000-0000-4000-8000-000000000ac7');
  assert.equal(consumed.find(Boolean).verifier_ciphertext,encryptedVerifier);
  const expiredHash='b'.repeat(64);
  await rpc('actv_mp_oauth_begin',[owner,multigatewayRace,false,expiredHash,browserHash,encryptedVerifier]);
  await db.query("update actv_payments.mercadopago_oauth_states set expires_at=now()-interval '1 second' where state_hash=$1",[expiredHash]);
  assert.equal(await rpc('actv_mp_oauth_consume',[expiredHash,browserHash,false]),null);
  const changedHash='c'.repeat(64);
  await rpc('actv_mp_oauth_begin',[owner,multigatewayRace,false,changedHash,browserHash,encryptedVerifier]);
  await chooseProvider('stripe');
  assert.equal(await rpc('actv_mp_oauth_consume',[changedHash,browserHash,false]),null);
  await chooseProvider('mercadopago');
  const renew = async () => {
    await rpc('actv_mp_oauth_begin',[owner,multigatewayRace,false,oauthHash,browserHash,encryptedVerifier]);
    return (await rpc('actv_mp_oauth_consume',[oauthHash,browserHash,false])).generation;
  };
  const generation=await renew();
  const expiry=new Date(Date.now()+3600000).toISOString();
  const saveArgs=[owner,multigatewayRace,organizerId,generation,false,mpCollector,'TEST-public-key',encryptedVerifier,encryptedVerifier,expiry];
  await assert.rejects(rpc('actv_mp_oauth_save',saveArgs,owner), /permission denied/);
  await assert.rejects(rpc('actv_mp_oauth_save',[randomUUID(),...saveArgs.slice(1)]), /autorizada/);
  await assert.rejects(rpc('actv_mp_oauth_save',[...saveArgs.slice(0,3),randomUUID(),...saveArgs.slice(4)]), /autorizada/);
  await rpc('actv_mp_oauth_save',saveArgs);
  assert.equal((await rpc('actv_mp_organizer_status',[multigatewayRace],owner)).ready,true);
  assert.equal((await rpc('actv_mp_oauth_credentials',[multigatewayRace,null,false])).collector_id,mpCollector);
  assert.equal(await rpc('actv_mp_oauth_credentials',[randomUUID(),null,false]),null);
  await db.query("update actv_payments.mercadopago_credentials set expires_at=now()+interval '1 minute' where organizer_id=$1",[organizerId]);
  const claims=await Promise.all(Array.from({length:8},()=>rpc('actv_mp_oauth_claim_refresh',[organizerId,false,mpCollector])));
  assert.equal(claims.filter(Boolean).length,1);
  const refreshClaim=claims.find(Boolean).refresh_claim;
  assert.ok(refreshClaim);
  assert.equal(await rpc('actv_mp_oauth_finish_refresh',[organizerId,false,mpCollector,randomUUID(),encryptedVerifier,encryptedVerifier,'TEST-public-key',expiry]),false);
  assert.equal(await rpc('actv_mp_oauth_finish_refresh',[organizerId,false,mpCollector,refreshClaim,encryptedVerifier,encryptedVerifier,'TEST-public-key',expiry]),true);
  await db.query("update actv_payments.mercadopago_credentials set expires_at=now()+interval '1 minute' where organizer_id=$1",[organizerId]);
  assert.ok((await rpc('actv_mp_oauth_claim_refresh',[organizerId,false,mpCollector])).refresh_claim);
  await db.query("update actv_payments.mercadopago_credentials set refresh_started=now()-interval '3 minutes' where organizer_id=$1",[organizerId]);
  assert.equal(await rpc('actv_mp_oauth_claim_refresh',[organizerId,false,mpCollector]),null);
  assert.equal(await rpc('actv_mp_oauth_credentials',[multigatewayRace,null,false]),null);
  assert.equal((await rpc('actv_mp_organizer_status',[multigatewayRace],owner)).ready,false);
  await assert.rejects(rpc('actv_mp_oauth_save',saveArgs),{code:'42501'});
  saveArgs[3]=await renew();
  await rpc('actv_mp_oauth_save',saveArgs);
  assert.equal((await rpc('actv_mp_configure_event',[multigatewayRace,true],owner)).online_enabled,true);
  assert.deepEqual((await rpc('actv_catalog',[multigatewayRace,null])).payment_providers,['mercadopago']);
  const directRace = await event(4);
  await db.query('update actv_payments.events set mercadopago_enabled=true,sandbox_fee_per_folio=1500 where event_id=$1', [directRace]);
  const secondOrganizer = randomUUID();
  const secondCollector = '555000099';
  await db.query('insert into actv_payments.organizers(id,name) values($1,$2)',[secondOrganizer,'Segundo organizador']);
  await db.query('insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready) values($1,false,$2,true)',[secondOrganizer,secondCollector]);
  const secondRace = await event(2,secondOrganizer);
  // Exercise the integrity constraint as the fixture owner, below RPC grants.
  const originalBinding=await db.query('select id from actv_payments.orders where account_id=$1 and not live_mode limit 1',[stripeAccount]);
  assert.equal(originalBinding.rowCount,1);
  await assert.rejects(db.query('update actv_payments.orders set organizer_id=$1 where id=$2',
    [secondOrganizer,originalBinding.rows[0].id]),{code:'23503',constraint:'actv_order_race_seller'});
  await assert.rejects(db.query('update actv_payments.accounts set organizer_id=$1 where account_id=$2 and not live_mode',
    [secondOrganizer,stripeAccount]),{code:'23503',constraint:'actv_order_stripe_seller'});
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1',[secondRace]);
  assert.equal(await rpc('actv_mp_direct_available',[secondRace,secondCollector,false]),true);
  assert.equal(await rpc('actv_mp_direct_available',[secondRace,mpCollector,false]),false);
  await assert.rejects(rpc('actv_reserve_mp_direct',[secondRace,randomUUID(),JSON.stringify([buyer]),'buyer@example.invalid',mpCollector,false]));
  const secondOrder = await rpc('actv_reserve_mp_direct',[secondRace,randomUUID(),JSON.stringify([buyer]),'buyer@example.invalid',secondCollector,false]);
  assert.equal(secondOrder.mercadopago_collector_id,secondCollector);
  const foreignAttempt = await rpc('actv_begin_mp_direct',[secondOrder.order_id]);
  await rpc('actv_record_mp_direct_notice',[foreignAttempt.id,'53338111',false]);
  await rpc('actv_record_mp_direct_notice',[foreignAttempt.id,'53338222',false]);
  await rpc('actv_mp_discard_foreign_notice',[foreignAttempt.id,'53338111',1]);
  assert.equal((await rpc('actv_claim_mp_direct',[secondOrder.order_id,false])).notice_payment_id,'53338222');
  await rpc('actv_mp_discard_foreign_notice',[foreignAttempt.id,'53338222',2]);
  assert.equal((await rpc('actv_claim_mp_direct',[secondOrder.order_id,false])).notice_payment_id,null);
  const feeHealth = async () => (await db.query('select actv_payments.payment_health(false) health')).rows[0].health;
  const beforeZero = (await feeHealth()).counts.mp_fee_unobserved_zero;
  assert.equal(secondOrder.application_fee_amount,0);
  await rpc('actv_apply_mp_direct',[foreignAttempt.id,'53338223','captured',0,null,0]);
  const afterZero = await feeHealth();
  assert.equal(afterZero.counts.mp_fee_unobserved_zero,beforeZero+1);
  assert.ok(!afterZero.mp_fee_attention.some(row=>row.order_id===secondOrder.order_id));
  await db.query('update actv_payments.mercadopago_attempts set fee_observed=1 where id=$1',[foreignAttempt.id]);
  assert.ok((await feeHealth()).mp_fee_attention.some(row=>row.order_id===secondOrder.order_id && row.expected===0 && row.observed===1));
  await db.query('update actv_payments.mercadopago_attempts set fee_observed=null where id=$1',[foreignAttempt.id]);
  const directRequest = randomUUID();
  const direct = await rpc('actv_reserve_mp_direct', [directRace,directRequest,JSON.stringify([buyer]),
    'buyer@example.invalid',mpCollector,false]);
  // A request and an order stay bound to the provider selected at reservation.
  await assert.rejects(rpc('actv_reserve_stripe_elements', [directRace,directRequest,JSON.stringify([buyer]),'buyer@example.invalid',false]));
  await assert.rejects(rpc('actv_authorize_provider_attempt', [direct.order_id,'online_intent','canonical']));
  assert.equal(await rpc('actv_recover_stripe_elements',[directRequest,directRace,false]),null);
  const stripeOnlyRequest = randomUUID();
  const stripeOnly = await rpc('actv_reserve_stripe_elements', [directRace,stripeOnlyRequest,JSON.stringify([buyer]),'stripe-only@example.invalid',false]);
  await assert.rejects(rpc('actv_reserve_mp_direct', [directRace,stripeOnlyRequest,JSON.stringify([buyer]),'stripe-only@example.invalid',mpCollector,false]));
  await assert.rejects(rpc('actv_begin_mp_direct',[stripeOnly.order_id]));
  assert.equal(await rpc('actv_recover_mp_direct',[stripeOnlyRequest,directRace,false]),null);
  await rpc('actv_close_stripe_elements',[stripeOnly.order_id,stripeAccount,false,null]);
  assert.equal(direct.mercadopago_direct,true);
  assert.equal(direct.application_fee_amount,1500);
  assert.equal(await rpc('actv_mp_direct_available',[directRace,mpCollector,false]),true);
  assert.equal(await rpc('actv_mp_direct_status',[direct.order_id,randomUUID()]),null);
  assert.deepEqual(await rpc('actv_recover_mp_direct',[directRequest,directRace,false]),direct);
  // A reservation created before a pause may resume when the event reopens.
  await db.query("insert into actv_payments.event_lifecycle(event_id,sales_paused) values($1,true)",[directRace]);
  await assert.rejects(rpc('actv_begin_mp_direct',[direct.order_id]),{code:'23514'});
  await db.query('update actv_payments.event_lifecycle set sales_paused=false where event_id=$1',[directRace]);
  const attempts = await Promise.all(Array.from({length:6},()=>rpc('actv_begin_mp_direct',[direct.order_id])));
  assert.equal(attempts.filter(attempt=>attempt.send).length,1);
  assert.equal(new Set(attempts.map(attempt=>attempt.id)).size,1);
  const directAttempt = attempts[0].id;
  await db.query('update actv_payments.event_lifecycle set sales_paused=true where event_id=$1',[directRace]);
  assert.equal((await rpc('actv_begin_mp_direct',[direct.order_id])).send,false);
  await db.query('update actv_payments.event_lifecycle set sales_paused=false where event_id=$1',[directRace]);
  assert.equal((await rpc('actv_close_mp_direct',[direct.order_id])).state,'pending');
  await rpc('actv_record_mp_direct_notice',[directAttempt,'53338001',false,'https://bank.example.invalid/3ds','Y2hhbGxlbmdl']);
  const claimedDirect = await rpc('actv_claim_mp_direct',[direct.order_id,false]);
  assert.equal(claimedDirect.notice_payment_id,'53338001');
  assert.equal(claimedDirect.challenge_request,'Y2hhbGxlbmdl');
  await rpc('actv_defer_mp_direct_lookup',[directAttempt,claimedDirect.checked_at,1,'mercadopago_rate_limited',120]);
  const { rows: [deferred] } = await db.query(
    "select retry_after > now()+interval '115 seconds' as delayed from actv_payments.mercadopago_attempts where id=$1",
    [directAttempt]);
  assert.equal(deferred.delayed,true,'Provider retry hint must survive receipt polling and worker claims');
  assert.equal((await rpc('actv_mp_attempt_state',[direct.order_id])).challenge_url,null,'A held lookup cannot revive an earlier challenge during backoff');
  const [openLookup] = await rpc('actv_admin_mp_reconciliation',[cashier,false,direct.order_id]);
  assert.equal(openLookup.id,directAttempt);
  assert.equal(openLookup.last_lookup_error,'mercadopago_rate_limited');
  assert.equal(openLookup.additional_charge,false);
  assert.deepEqual(await rpc('actv_admin_mp_reconciliation',[cashier,true,direct.order_id]),[]);
  await assert.rejects(rpc('actv_admin_mp_reconciliation',[randomUUID(),false,direct.order_id]),/No autorizado/);
  await db.query("update actv_payments.mercadopago_attempts set checked_at=now()-interval '16 seconds',retry_after=now()+interval '1 minute' where id=$1",[directAttempt]);
  assert.equal(await rpc('actv_claim_mp_direct',[direct.order_id,false]),null);
  assert.equal((await rpc('actv_begin_mp_direct',[direct.order_id])).send,false);
  await rpc('actv_record_mp_direct_notice',[directAttempt,'53338001',false]);
  // Replays are acknowledged without shortening a provider outage backoff.
  await Promise.all(Array.from({length:10},()=>rpc('actv_record_mp_direct_notice',[directAttempt,'53338001',false])));
  assert.equal(await rpc('actv_claim_mp_direct',[direct.order_id,false]),null);
  await db.query("update actv_payments.mercadopago_attempts set retry_after=now()-interval '1 second' where id=$1",[directAttempt]);
  const resumedDirect = await rpc('actv_claim_mp_direct',[direct.order_id,false]);
  assert.equal(resumedDirect.notice_version,2);
  await rpc('actv_note_mp_direct_lookup',[directAttempt,resumedDirect.checked_at,2,null]);
  await rpc('actv_defer_mp_direct_lookup',[directAttempt,claimedDirect.checked_at,1,'late_failure',3600]);
  assert.deepEqual((await db.query('select lookup_failures,last_lookup_error,retry_after from actv_payments.mercadopago_attempts where id=$1',[directAttempt])).rows[0],
    { lookup_failures:0,last_lookup_error:null,retry_after:null });
  assert.deepEqual(await rpc('actv_admin_mp_reconciliation',[cashier,false,direct.order_id]),[]);
  assert.equal((await rpc('actv_apply_mp_direct',[directAttempt,'53338001','action_required',0,null,2])).state,'pending');
  const directPaid = await rpc('actv_apply_mp_direct',[directAttempt,'53338001','captured',0,1500,2]);

  // A fresh notification after the first refresh commits must still wake it.
  assert.equal(await rpc('actv_queue_bound_mp_direct_notice',['53338001',false]),true);
  const refreshing = await rpc('actv_claim_mp_direct',[direct.order_id,false]);
  assert.equal(refreshing.notice_payment_id,'53338001');
  await Promise.all(Array.from({length:10},()=>rpc('actv_queue_bound_mp_direct_notice',['53338001',false])));
  assert.equal(await rpc('actv_claim_mp_direct',[direct.order_id,false]),null);
  await rpc('actv_note_mp_direct_lookup',[directAttempt,refreshing.checked_at,refreshing.notice_version,'late_lookup']);
  await db.query("update actv_payments.mercadopago_attempts set retry_after=now()-interval '1 second' where id=$1",[directAttempt]);
  const followup = await rpc('actv_claim_mp_direct',[direct.order_id,false]);
  assert.equal(followup.notice_version,refreshing.notice_version+1);
  assert.deepEqual((await rpc('actv_apply_mp_direct',[directAttempt,'53338001','captured',0,1500,followup.notice_version])).registrations,directPaid.registrations);
  assert.equal(directPaid.state,'issued');
  assert.equal(directPaid.mercadopago_payment_id,'53338001');
  assert.deepEqual(await rpc('actv_apply_mp_direct',[directAttempt,'53338001','captured',0,1500,1]),directPaid);
  assert.equal((await rpc('actv_apply_mp_direct',[directAttempt,'53338001','reversed',50000,1500,1])).state,'voided');
  assert.deepEqual((await rpc('actv_apply_mp_direct',[directAttempt,'53338001','captured',0,1500,1])).registrations,[]);
  const group = await rpc('actv_reserve_mp_direct',[directRace,randomUUID(),JSON.stringify([
    {...buyer,nombre:'Primero'}, {...buyer,nombre:'Segundo',telefono:'8685550112'},
  ]),'group@example.invalid',mpCollector,false]);
  const firstAttempt = await rpc('actv_begin_mp_direct',[group.order_id]);
  await rpc('actv_reject_mp_submission',[firstAttempt.id,false]);
  const secondAttempt = await rpc('actv_begin_mp_direct',[group.order_id]);
  const groupPaid = await rpc('actv_apply_mp_direct',[firstAttempt.id,'53338002','captured',0,3000,0]);
  assert.equal(groupPaid.registrations.length,2);
  await rpc('actv_apply_mp_direct',[secondAttempt.id,'53338003','captured',0,3000,0]);
  const selection = (await db.query(`select i.id,r.folio_asignado,r.actv_eligible from actv_payments.items i
    join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=$1 order by i.number`,[group.order_id])).rows;
  // A paid sibling must not mask a missing folio. Roll back the synthetic discrepancy.
  const probe = await db.connect();
  try {
    await probe.query('begin');
    const hasGap = async () => (await probe.query(
      'select actv_payments.payment_health(false) health'
    )).rows[0].health.captured_without_eligible_folios.some(row => row.order_id === group.order_id);
    assert.equal(await hasGap(), false);
    await probe.query('update public.inscripciones set actv_eligible=false where actv_order_item_id=$1', [selection[1].id]);
    assert.equal(await hasGap(), true);
  } finally {
    await probe.query('rollback');
    probe.release();
  }
  const duplicate = target=>rpc('actv_begin_mp_scoped_refund',[cashier,group.order_id,null,null,null,null,target]);
  await assert.rejects(duplicate(firstAttempt.id),{code:'23514'});
  const duplicateRequests=await Promise.all([duplicate(secondAttempt.id),duplicate(secondAttempt.id)]);
  assert.equal(duplicateRequests[0].id,duplicateRequests[1].id);
  assert.equal(duplicateRequests[0].payment_id,'53338003');
  assert.equal((await rpc('actv_read_mp_refund_recovery',[cashier,group.order_id,null,secondAttempt.id])).id,duplicateRequests[0].id);
  const duplicateMovement=[duplicateRequests[0].id,secondAttempt.id,'73338003','succeeded'];
  await assert.rejects(rpc('actv_record_mp_scoped_refund',duplicateMovement),{code:'23514'});
  await rpc('actv_record_mp_dispatch_result',[...duplicateMovement.slice(0,3),'pending']);
  const duplicateClaims=await Promise.all([rpc('actv_claim_mp_known_refund',[]),rpc('actv_claim_mp_known_refund',[])]);
  assert.equal(duplicateClaims.filter(Boolean).length,1);
  const duplicateLookup=duplicateClaims.find(Boolean);
  assert.equal(duplicateLookup.duplicate,true);
  assert.equal(duplicateLookup.payment_id,'53338003');
  assert.equal(duplicateLookup.provider_refund_id,'73338003');
  assert.equal(duplicateLookup.amount,100000);
  await rpc('actv_defer_mp_refund_lookup',[duplicateLookup.id,'73338003',duplicateLookup.recovery_after,3600]);
  assert.ok((await db.query("select recovery_after>now()+interval '59 minutes' as deferred from actv_payments.mp_duplicate_refunds where id=$1",[duplicateLookup.id])).rows[0].deferred);
  await rpc('actv_record_mp_scoped_refund',duplicateMovement);
  assert.deepEqual(await rpc('actv_mp_direct_status',[group.order_id,group.status_token]),groupPaid);
  const request = randomUUID();
  const partial = id=>rpc('actv_begin_mp_scoped_refund',[cashier,group.order_id,id,[selection[0].id],'Parcial de ensayo',true,null]);
  const partialRequest=await partial(request);
  assert.equal(partialRequest.payment_id,'53338002');
  assert.equal(partialRequest.amount,50000);
  assert.equal((await rpc('actv_read_mp_refund_recovery',[cashier,group.order_id,request,null])).amount,50000);
  await assert.rejects(rpc('actv_read_mp_refund_recovery',[randomUUID(),group.order_id,request,null]),{code:'42501'});
  assert.equal((await partial(request)).id,request);
  await assert.rejects(partial(randomUUID()),{code:'23514'});
  const firstMovement=[request,firstAttempt.id,'73338002','succeeded'];
  await assert.rejects(rpc('actv_record_mp_dispatch_result',firstMovement),{code:'23514'});
  assert.equal(await rpc('actv_claim_mp_refund_dispatch',[request,firstAttempt.id]),true);
  await rpc('actv_record_mp_dispatch_result',firstMovement);
  await rpc('actv_record_mp_scoped_refund',firstMovement);
  await rpc('actv_apply_mp_direct',[firstAttempt.id,'53338002','captured',0,3000,0]);
  const after = (await db.query(`select i.id,r.folio_asignado,r.actv_eligible from actv_payments.items i
    join public.inscripciones r on r.actv_order_item_id=i.id where i.order_id=$1 order by i.number`,[group.order_id])).rows;
  assert.deepEqual(after,selection.map((row,i)=>({...row,actv_eligible:i===1})));
  assert.equal((await db.query('select actv_payments.settled_partial_refund($1) as settled',[group.order_id])).rows[0].settled,true);
  assert.equal((await db.query('select count(*)::int n from actv_payments.actionable_payment_reviews(false) where order_id=$1',[group.order_id])).rows[0].n,0);
  assert.deepEqual((await db.query('select amount::int from actv_payments.mercadopago_refund_movements where order_id=$1',[group.order_id])).rows,[{amount:50000}]);
  const afterRefund = (await db.query('select actv_payments.payment_health(false) health')).rows[0].health;
  assert.ok(!afterRefund.captured_without_eligible_folios.some(row => row.order_id === group.order_id),
    'A confirmed participant refund explains the missing folio');
  // A second refund may be pending after the first succeeded. Include it in
  // both admin projections and the existing operational refund recovery alert.
  const nextRequest = randomUUID();
  await rpc('actv_begin_mp_scoped_refund',[cashier,group.order_id,nextRequest,[selection[1].id],'Segundo parcial de ensayo',true,null]);
  const match = await rpc('actv_find_admin_payment',[cashier,false,null,group.order_id,null,null,0]);
  assert.equal(match.rows[0].refund_status,'requested');
  assert.deepEqual(match.rows[0].participant_refund_summary,{
    requested:{count:1,amount:50000},succeeded:{count:1,amount:50000}
  });
  assert.equal(match.rows[0].mp_observed_fee,3000);
  for (const observed of [null,3001]) {
    await db.query('update actv_payments.mercadopago_attempts set fee_observed=$1 where id=$2',[observed,firstAttempt.id]);
    const fees=(await db.query('select actv_payments.payment_health(false) health')).rows[0].health;
    assert.ok(fees.mp_fee_attention.some(row=>row.order_id===group.order_id && row.expected===3000 && row.observed===observed));
    assert.equal((await rpc('actv_find_admin_payment',[cashier,false,null,group.order_id,null,null,0])).rows[0].mp_observed_fee,observed);
  }
  await db.query('update actv_payments.mercadopago_attempts set fee_observed=3000 where id=$1',[firstAttempt.id]);

  const day = (await db.query("select (now() at time zone 'America/Matamoros')::date::text today")).rows[0].today;
  const ledger = await rpc('actv_list_admin_payments',[cashier,false,day,day,null,null,group.order_id,0]);
  assert.equal(ledger.rows[0].refund_status,'requested');
  assert.deepEqual(ledger.rows[0].participant_refund_summary,match.rows[0].participant_refund_summary);
  const health = (await db.query('select actv_payments.payment_health(false) health')).rows[0].health;
  assert.ok(health.captured_without_eligible_folios.some(row => row.order_id === group.order_id),
    'Keep the whole-order alert while the last folio is held');
  assert.ok(health.refund_recovery.examples.some(row=>row.id===nextRequest && row.payment_provider==='mercadopago'));
  assert.equal(await rpc('actv_cancel_unsubmitted_mp_refund',[cashier,group.order_id,nextRequest,'Solicitud sin envio']),true);
  assert.equal(await rpc('actv_claim_mp_refund_dispatch',[nextRequest,firstAttempt.id]),false);
  await assert.rejects(rpc('actv_record_mp_scoped_refund',[nextRequest,firstAttempt.id,'73338991','succeeded']));
  assert.equal((await db.query('select actv_eligible from public.inscripciones where actv_order_item_id=$1',[selection[1].id])).rows[0].actv_eligible,true);
  const uncertain = randomUUID();
  await rpc('actv_begin_mp_scoped_refund',[cashier,group.order_id,uncertain,[selection[1].id],'Envio sin respuesta',true,null]);
  assert.equal(await rpc('actv_claim_mp_refund_dispatch',[uncertain,firstAttempt.id]),true);
  assert.equal(await rpc('actv_cancel_unsubmitted_mp_refund',[cashier,group.order_id,uncertain,'No autorizado por estado']),false);
  assert.equal((await db.query('select actv_eligible from public.inscripciones where actv_order_item_id=$1',[selection[1].id])).rows[0].actv_eligible,false);
  assert.equal(await rpc('actv_claim_mp_known_refund',[]),null);
  const reviewed = [cashier,group.order_id,uncertain,firstAttempt.id,'53338002','73338993',50000,[selection[1].id],new Date().toISOString(),'CASE-1337','pending'];
  const bind = (changes={})=>rpc('actv_bind_mp_reviewed_refund',Object.assign([...reviewed],changes));
  await assert.rejects(bind({0:randomUUID()}),{code:'42501'});
  for (const change of [{7:[selection[0].id]}, {5:'73338002'}, {9:''}, {6:1}, {8:new Date(Date.now()+3600000).toISOString()}]) {
    await assert.rejects(bind(change),{code:'23514'});
  }
  assert.equal((await db.query('select count(*)::int n from actv_payments.mp_refund_review where request_id=$1',[uncertain])).rows[0].n,0);
  await assert.rejects(rpc('actv_record_mp_scoped_refund',[uncertain,firstAttempt.id,'73338993','pending']),{code:'23514'});
  const verifiedBindings=await Promise.all([bind(),bind()]);
  assert.deepEqual(verifiedBindings.map(v=>v.status),['pending','pending']);
  await assert.rejects(bind({5:'73338994'}),{code:'23514'});
  assert.equal((await db.query('select count(*)::int n from actv_payments.mp_refund_review where request_id=$1 and operator_id=$2 and support_case=$3',[uncertain,cashier,'CASE-1337'])).rows[0].n,1);
  const poll = await rpc('actv_claim_mp_known_refund',[]);
  assert.equal(poll.id,uncertain);
  assert.deepEqual(poll.known_refunds,{'73338002':50000});
  assert.equal(poll.provider_refund_id,'73338993');
  await rpc('actv_defer_mp_refund_lookup',[poll.id,poll.provider_refund_id,poll.recovery_after,3600]);
  const refundHold = await db.query(
    "select recovery_after > now()+interval '59 minutes' as delayed from actv_payments.participant_refund_requests where id=$1",
    [poll.id]);
  assert.equal(refundHold.rows[0].delayed,true);
  assert.equal(await rpc('actv_claim_mp_known_refund',[]),null);
  // Preserve uncertain state in this isolated fixture; do not reissue money.
  await rpc('actv_apply_mp_direct',[firstAttempt.id,'53338002','reversed',60000,3000,0]);
  assert.equal((await db.query(`select count(*)::int n from actv_payments.financial_item_state($1) where eligible`,[group.order_id])).rows[0].n,0);
  assert.equal((await db.query('select actv_payments.settled_partial_refund($1) as settled',[group.order_id])).rows[0].settled,false);
  assert.equal((await db.query('select count(*)::int n from actv_payments.actionable_payment_reviews(false) where order_id=$1',[group.order_id])).rows[0].n,1);
  const rejectedRace = await event(3);
  await db.query('update actv_payments.events set mercadopago_enabled=true,sandbox_fee_per_folio=1500 where event_id=$1',[rejectedRace]);
  const rejectedPayer = await rpc('actv_reserve_mp_direct',[rejectedRace,randomUUID(),JSON.stringify([buyer]),'payer@example.invalid',mpCollector,false]);
  const payerAttempt = await rpc('actv_begin_mp_direct',[rejectedPayer.order_id]);
  assert.equal(await rpc('actv_read_mp_payer_rejection',[cashier,rejectedPayer.order_id,payerAttempt.id]),null);
  await rpc('actv_note_mp_submission_outcome',[payerAttempt.id,false,'provider_response_error',400,'bad_request',['4050']]);
  assert.equal((await rpc('actv_read_mp_payer_rejection',[cashier,rejectedPayer.order_id,payerAttempt.id])).collector,mpCollector);
  await assert.rejects(rpc('actv_resolve_mp_payer_rejection',[randomUUID(),rejectedPayer.order_id,payerAttempt.id,'Sin cobro']),{code:'42501'});
  assert.equal(await rpc('actv_resolve_mp_payer_rejection',[cashier,rejectedPayer.order_id,payerAttempt.id,'Rechazo confirmado por proveedor']),true);
  assert.equal((await rpc('actv_mp_direct_status',[rejectedPayer.order_id,rejectedPayer.status_token])).state,'closed');
  assert.equal(await rpc('actv_resolve_mp_payer_rejection',[cashier,rejectedPayer.order_id,payerAttempt.id,'Repeticion']),false);
  const conflicted = await rpc('actv_reserve_mp_direct',[rejectedRace,randomUUID(),JSON.stringify([buyer]),'payer2@example.invalid',mpCollector,false]);
  const conflictedAttempt = await rpc('actv_begin_mp_direct',[conflicted.order_id]);
  await rpc('actv_note_mp_submission_outcome',[conflictedAttempt.id,false,'provider_response_error',400,'bad_request',['4050']]);
  await rpc('actv_record_mp_direct_notice',[conflictedAttempt.id,'53338992',false]);
  assert.equal(await rpc('actv_resolve_mp_payer_rejection',[cashier,conflicted.order_id,conflictedAttempt.id,'Aviso contradictorio']),false);
  const expiryRace = await event(15);
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1',[expiryRace]);
  const reserveExpiry = suffix => rpc('actv_reserve_mp_direct',[expiryRace,randomUUID(),JSON.stringify([buyer]),`${suffix}@example.invalid`,mpCollector,false]);
  const abandoned = await reserveExpiry('abandoned');
  const expiredRejected = await reserveExpiry('terminal-rejection');
  const terminalAttempt = await rpc('actv_begin_mp_direct',[expiredRejected.order_id]);
  await rpc('actv_apply_mp_direct',[terminalAttempt.id,'53338993','rejected',0,null,0]);
  const unknown = await reserveExpiry('unknown');
  const unknownAttempt = await rpc('actv_begin_mp_direct',[unknown.order_id]);
  const queued = await reserveExpiry('queued-rejection');
  const queuedAttempt = await rpc('actv_begin_mp_direct',[queued.order_id]);
  await rpc('actv_apply_mp_direct',[queuedAttempt.id,'53338994','rejected',0,null,0]);
  await rpc('actv_record_mp_direct_notice',[queuedAttempt.id,'53338994',false]);
  const challenged = await reserveExpiry('challenge');
  const challengedAttempt = await rpc('actv_begin_mp_direct',[challenged.order_id]);
  await rpc('actv_apply_mp_direct',[challengedAttempt.id,'53338995','action_required',0,null,0]);
  const fresh = await reserveExpiry('fresh');
  const capturedExpiry = await reserveExpiry('captured');
  const capturedExpiryAttempt = await rpc('actv_begin_mp_direct',[capturedExpiry.order_id]);
  await rpc('actv_apply_mp_direct',[capturedExpiryAttempt.id,'53338996','captured',0,0,0]);
  await db.query("update actv_payments.orders set expires_at=now()-interval '10 minutes' where id=any($1::uuid[])",
    [[abandoned,expiredRejected,unknown,queued,challenged,capturedExpiry].map(order=>order.order_id)]);
  await assert.rejects(rpc('actv_close_expired_mp_orders',[20],cashier),{code:'42501'});
  assert(await rpc('actv_close_expired_mp_orders',[100])>=2);
  const orderState = async order => (await rpc('actv_mp_direct_status',[order.order_id,order.status_token])).state;
  assert.equal(await orderState(abandoned),'closed');
  assert.equal(await orderState(expiredRejected),'closed');
  const pastReview=[cashier,false,expiredRejected.order_id];
  const historyRows=await rpc('actv_admin_mp_reconciliation',pastReview);
  assert.equal(historyRows.length,1);
  assert.equal(historyRows[0].historical_only,true);
  assert.equal(await rpc('actv_begin_mp_expired_attempt_resolution',[cashier,expiredRejected.order_id,terminalAttempt.id,'Historical closed order']),false);
  assert.equal(historyRows[0].payment_id,'53338993');
  assert.deepEqual(await rpc('actv_admin_mp_reconciliation',[cashier,true,expiredRejected.order_id]),[]);
  await assert.rejects(rpc('actv_admin_mp_reconciliation',[randomUUID(),false,expiredRejected.order_id]),{code:'42501'});
  assert.equal(await orderState(expiredRejected),'closed');
  assert.equal(await orderState(unknown),'pending');
  assert.equal(await orderState(queued),'pending');
  assert.equal(await orderState(challenged),'pending');
  assert.equal(await orderState(fresh),'pending');
  assert.equal(await orderState(capturedExpiry),'issued');
  assert.equal(await rpc('actv_close_expired_mp_orders',[100]),0);
  assert.equal(await rpc('actv_begin_mp_expired_attempt_resolution',[cashier,unknown.order_id,unknownAttempt.id,'Sin referencia']),false);
  await assert.rejects(rpc('actv_read_mp_attempt_for_review',[randomUUID(),challenged.order_id,challengedAttempt.id]),{code:'42501'});
  const reviewAttempt = await rpc('actv_read_mp_attempt_for_review',[cashier,challenged.order_id,challengedAttempt.id]);
  assert.equal(reviewAttempt.payment_id,'53338995');
  assert.equal(reviewAttempt.has_capture,false);
  assert.equal((await rpc('actv_admin_mp_reconciliation',[cashier,false,challenged.order_id]))[0].state,'action_required');
  assert.equal(await rpc('actv_begin_mp_expired_attempt_resolution',[cashier,challenged.order_id,challengedAttempt.id,'Cancelación verificada']),true);
  assert.equal(await rpc('actv_finish_mp_expired_attempt_resolution',[cashier,challenged.order_id,challengedAttempt.id,'53338999','cancelled']),false);
  // A real cancellation webhook can win the race with the manager's GET.
  await rpc('actv_record_mp_direct_notice',[challengedAttempt.id,'53338995',false]);
  assert.equal(await rpc('actv_finish_mp_expired_attempt_resolution',[cashier,challenged.order_id,challengedAttempt.id,'53338995','cancelled']),false);
  await rpc('actv_apply_mp_direct',[challengedAttempt.id,'53338995','rejected',0,null,1]);
  assert.equal(await rpc('actv_close_expired_mp_orders',[100]),1);
  assert.equal((await rpc('actv_admin_mp_reconciliation',[cashier,false,challenged.order_id]))[0].resolution_pending,true);
  assert.equal(await rpc('actv_finish_mp_expired_attempt_resolution',[cashier,challenged.order_id,challengedAttempt.id,'53338995','cancelled']),true);
  assert.equal(await rpc('actv_finish_mp_expired_attempt_resolution',[cashier,challenged.order_id,challengedAttempt.id,'53338995','cancelled']),true);
  assert.equal(await orderState(challenged),'closed');
  assert.equal(await rpc('actv_begin_mp_expired_attempt_resolution',[cashier,challenged.order_id,challengedAttempt.id,'Stale review after completion']),false);
  assert.deepEqual(await rpc('actv_admin_mp_reconciliation',[cashier,false,challenged.order_id]),[]);
  assert.equal((await db.query('select count(*)::int n from actv_payments.mp_expired_attempt_resolution where attempt_id=$1',[challengedAttempt.id])).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from actv_payments.captures where order_id=any($1::uuid[])',[[abandoned.order_id,expiredRejected.order_id,challenged.order_id]])).rows[0].n,0);
  const lateRecovered = await rpc('actv_apply_mp_direct',[terminalAttempt.id,'53338993','captured',0,0,0]);
  assert.equal(lateRecovered.registrations.length,1);
  assert.deepEqual((await rpc('actv_apply_mp_direct',[terminalAttempt.id,'53338993','captured',0,0,0])).registrations,lateRecovered.registrations);
  console.log('[payment-recovery] Expired reservations close safely; ambiguous, notified, captured and fresh orders remain protected');
  // A paid replacement takes the last spot before the first buyer's bank responds.
  const finalSpot = await event(1);
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1', [finalSpot]);
  async function reserveLastSpot(email) {
    const order = await rpc('actv_reserve_mp_direct', [finalSpot, randomUUID(), JSON.stringify([buyer]), email, mpCollector, false]);
    const attempt = await rpc('actv_prepare_mp_direct', [order.order_id]);
    assert.equal(await rpc('actv_claim_mp_dispatch', [order.order_id, attempt.id, false]), true);
    return { orderId: order.order_id, attemptId: attempt.id };
  }
  const original = await reserveLastSpot('late@example.invalid');
  await db.query("update actv_payments.orders set expires_at=now()-interval '1 minute' where id=$1", [original.orderId]);
  const replacement = await reserveLastSpot('replacement@example.invalid');
  const winner = await rpc('actv_apply_mp_direct', [replacement.attemptId, '53338771', 'captured', 0, 0, 0]);
  assert.equal(winner.state, 'issued');
  assert.equal(winner.registrations.length, 1);
  for (let delivery = 0; delivery < 2; delivery++) {
    const latePayment = await rpc('actv_apply_mp_direct', [original.attemptId, '53338772', 'captured', 0, 0, 0]);
    assert.equal(latePayment.state, 'review');
    assert.deepEqual(latePayment.registrations, []);
  }
  const lateSettlement = await db.query(`select o.state, c.amount=o.amount as funded,
    (select count(*)::int from inscripciones where evento_id=o.event_id) as participants
    from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id where o.id=$1`, [original.orderId]);
  assert.deepEqual(lateSettlement.rows, [{ state:'review', funded:true, participants:1 }]);
  console.log('[payment-recovery] Late payment retained for review with one occupied spot and no extra folio');
  const dispatchRace=await event(8);
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1',[dispatchRace]);
  const reserveDispatch=suffix=>rpc('actv_reserve_mp_direct',[dispatchRace,randomUUID(),JSON.stringify([buyer]),`${suffix}@example.invalid`,mpCollector,false]);
  const raceDispatch=await reserveDispatch('concurrent-dispatch');
  await assert.rejects(rpc('actv_acquire_mp_dispatch',[raceDispatch.order_id,true]),{code:'23514'});
  await assert.rejects(rpc('actv_acquire_mp_dispatch',[raceDispatch.order_id,false],cashier),{code:'42501'});
  const grants=await Promise.all(Array.from({length:8},()=>rpc('actv_acquire_mp_dispatch',[raceDispatch.order_id,false])));
  assert.equal(grants.filter(x=>x.send).length,1);
  assert.equal(new Set(grants.map(x=>x.id)).size,1);
  await rpc('actv_apply_mp_direct',[grants[0].id,'663344559','rejected',0,null,0]);
  assert.equal((await rpc('actv_close_mp_direct',[raceDispatch.order_id])).state,'closed');
  const neverSent=await reserveDispatch('never-sent');
  const prepared=await rpc('actv_prepare_mp_direct',[neverSent.order_id]);
  const retryPrepared=await rpc('actv_prepare_mp_direct',[neverSent.order_id]);
  assert.equal(prepared.send,true);assert.equal(retryPrepared.send,true);assert.equal(retryPrepared.id,prepared.id);
  assert.equal((await rpc('actv_begin_mp_direct',[neverSent.order_id])).send,false,'Old writer cannot dispatch a prepared attempt');
  assert.equal((await rpc('actv_mp_attempt_state',[neverSent.order_id])).dispatch_available,true);
  await db.query("update actv_payments.mercadopago_attempts set checked_at=now()-interval '20 minutes' where id=$1",[prepared.id]);
  assert.equal(await rpc('actv_claim_mp_direct',[neverSent.order_id,false]),null,'Never-dispatched attempts are not provider lookups');
  const sent=await reserveDispatch('dispatch-claimed');
  const sendAttempt=await rpc('actv_prepare_mp_direct',[sent.order_id]);
  assert.equal(await rpc('actv_claim_mp_dispatch',[sent.order_id,prepared.id,false]),false);
  await assert.rejects(rpc('actv_claim_mp_dispatch',[sent.order_id,sendAttempt.id,false],cashier),{code:'42501'});
  assert.equal(await rpc('actv_claim_mp_dispatch',[sent.order_id,sendAttempt.id,true]),false);
  const dispatchClaims=await Promise.all(Array.from({length:6},()=>rpc('actv_claim_mp_dispatch',[sent.order_id,sendAttempt.id,false])));
  assert.equal(dispatchClaims.filter(Boolean).length,1);
  assert.equal((await rpc('actv_prepare_mp_direct',[sent.order_id])).send,false);
  assert.equal((await rpc('actv_mp_attempt_state',[sent.order_id])).dispatch_available,false);
  const legacyDispatch=await reserveDispatch('legacy-dispatch');
  const legacyAttempt=await rpc('actv_begin_mp_direct',[legacyDispatch.order_id]);
  assert.equal(legacyAttempt.send,true);
  const recoveredLegacy=await rpc('actv_prepare_mp_direct',[legacyDispatch.order_id]);
  assert.equal(recoveredLegacy.id,legacyAttempt.id);assert.equal(recoveredLegacy.send,false);
  assert.equal(await rpc('actv_claim_mp_dispatch',[legacyDispatch.order_id,legacyAttempt.id,false]),false);
  const olderNoticeOrder=await reserveDispatch('older-notice');
  const olderAttempt=await rpc('actv_begin_mp_direct',[olderNoticeOrder.order_id]);
  await rpc('actv_apply_mp_direct',[olderAttempt.id,'53338991','rejected',0,null,0]);
  const newerAttempt=await rpc('actv_prepare_mp_direct',[olderNoticeOrder.order_id]);
  await rpc('actv_record_mp_direct_notice',[olderAttempt.id,'53338991',false]);
  assert.equal((await rpc('actv_prepare_mp_direct',[olderNoticeOrder.order_id])).send,false);
  assert.equal(await rpc('actv_claim_mp_dispatch',[olderNoticeOrder.order_id,newerAttempt.id,false]),false);
  assert.equal((await rpc('actv_mp_attempt_state',[olderNoticeOrder.order_id])).notice_pending,true);
  assert.equal((await rpc('actv_close_mp_direct',[olderNoticeOrder.order_id])).state,'pending');
  const noticed=await reserveDispatch('dispatch-noticed');
  const notified=await rpc('actv_prepare_mp_direct',[noticed.order_id]);
  await rpc('actv_record_mp_direct_notice',[notified.id,'53338997',false]);
  assert.equal(await rpc('actv_claim_mp_dispatch',[noticed.order_id,notified.id,false]),false);
  assert.equal((await rpc('actv_claim_mp_direct',[noticed.order_id,false])).id,notified.id);
  const pausedDraft=await reserveDispatch('dispatch-paused');
  const pausedAttempt=await rpc('actv_prepare_mp_direct',[pausedDraft.order_id]);
  await db.query('update actv_payments.sales_control set paused=true where singleton');
  try { assert.equal(await rpc('actv_claim_mp_dispatch',[pausedDraft.order_id,pausedAttempt.id,false]),false); }
  finally { await db.query('update actv_payments.sales_control set paused=false where singleton'); }
  const waitingDraft=await reserveDispatch('dispatch-waiting');
  const waitingAttempt=await rpc('actv_prepare_mp_direct',[waitingDraft.order_id]);
  const eventLock=await db.connect();
  let waitingDispatch;
  try {
    await db.query("update actv_payments.orders set expires_at=clock_timestamp()+interval '1 second' where id=$1",[waitingDraft.order_id]);
    await eventLock.query('begin');
    await eventLock.query('select id from public.eventos where id=$1 for update',[dispatchRace]);
    waitingDispatch=rpc('actv_claim_mp_dispatch',[waitingDraft.order_id,waitingAttempt.id,false]);
    await new Promise(resolve=>setTimeout(resolve,1300));
    await eventLock.query('commit');
  } finally { await eventLock.query('rollback');eventLock.release(); }
  assert.equal(await waitingDispatch,false,'Dispatch must recheck expiry after waiting for the event lock');
  await db.query("update actv_payments.orders set expires_at=now()-interval '10 minutes' where id=any($1::uuid[])",
    [[neverSent,sent,noticed,pausedDraft,legacyDispatch,olderNoticeOrder,waitingDraft].map(order=>order.order_id)]);
  assert.equal(await rpc('actv_close_expired_mp_orders',[100]),3);
  assert.equal(await orderState(neverSent),'closed');assert.equal(await orderState(pausedDraft),'closed');
  assert.equal(await orderState(sent),'pending');assert.equal(await orderState(noticed),'pending');
  assert.equal(await orderState(legacyDispatch),'pending');assert.equal(await orderState(olderNoticeOrder),'pending');
  assert.equal(await orderState(waitingDraft),'closed');
  assert.equal(await rpc('actv_claim_mp_dispatch',[neverSent.order_id,prepared.id,false]),false);
  const retained=await db.query('select state,dispatch_prepared,dispatch_claimed_at,payment_id from actv_payments.mercadopago_attempts where id=$1',[prepared.id]);
  assert.deepEqual(retained.rows[0],{state:'rejected',dispatch_prepared:true,dispatch_claimed_at:null,payment_id:null});
  assert.equal((await db.query('select count(*)::int n from actv_payments.captures where order_id=any($1::uuid[])',[[neverSent.order_id,pausedDraft.order_id]])).rows[0].n,0);
  // Even after a proved-unsubmitted closure, an authenticated late notice
  // must still be eligible for authoritative recovery of the original order.
  await rpc('actv_record_mp_direct_notice',[prepared.id,'53338998',false]);
  const lateDispatchNotice=await rpc('actv_claim_mp_direct',[neverSent.order_id,false]);
  assert.equal(lateDispatchNotice.id,prepared.id);
  assert.equal(lateDispatchNotice.notice_payment_id,'53338998');
  const lateDispatchCapture=await rpc('actv_apply_mp_direct',[prepared.id,'53338998','captured',0,0,lateDispatchNotice.notice_version]);
  assert.equal(lateDispatchCapture.order_id,neverSent.order_id);
  assert.equal(lateDispatchCapture.registrations.length,1);
  assert.deepEqual((await rpc('actv_apply_mp_direct',[prepared.id,'53338998','captured',0,0,lateDispatchNotice.notice_version])).registrations,lateDispatchCapture.registrations);
  console.log('[payment-recovery] Prepared dispatch can safely expire; claimed, notified and legacy attempts retain their original obligations');
  const recoveryRace=await event(10);
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1',[recoveryRace]);
  const reserveRecovery=suffix=>rpc('actv_reserve_mp_direct',[recoveryRace,randomUUID(),JSON.stringify([buyer]),`${suffix}@example.invalid`,mpCollector,false]);
  const foreignOnly=await reserveRecovery('foreign-only');
  const foreignOnlyAttempt=await rpc('actv_prepare_mp_direct',[foreignOnly.order_id]);
  await rpc('actv_record_mp_direct_notice',[foreignOnlyAttempt.id,'93338901',false]);
  await rpc('actv_mp_discard_foreign_notice',[foreignOnlyAttempt.id,'93338901',1]);
  assert.equal((await rpc('actv_mp_attempt_state',[foreignOnly.order_id])).notice_pending,true,'Legacy worker may not clear a prepared notice');
  await assert.rejects(rpc('actv_mp_confirm_foreign_notice',[foreignOnlyAttempt.id,'93338901',1],cashier),{code:'42501'});
  assert.equal(await rpc('actv_mp_confirm_foreign_notice',[foreignOnlyAttempt.id,'93338901',1]),true);
  assert.equal((await rpc('actv_mp_attempt_state',[foreignOnly.order_id])).dispatch_available,true);
  await rpc('actv_record_mp_direct_notice',[foreignOnlyAttempt.id,'93338902',false]);
  assert.equal(await rpc('actv_mp_confirm_foreign_notice',[foreignOnlyAttempt.id,'93338902',2]),true);
  assert.equal((await rpc('actv_mp_attempt_state',[foreignOnly.order_id])).dispatch_available,true,'All consecutive foreign notices were verified');
  const noticeGap=await reserveRecovery('foreign-notice-gap');
  const noticeGapAttempt=await rpc('actv_prepare_mp_direct',[noticeGap.order_id]);
  await rpc('actv_record_mp_direct_notice',[noticeGapAttempt.id,'93338903',false]);
  await rpc('actv_record_mp_direct_notice',[noticeGapAttempt.id,'93338904',false]);
  assert.equal(await rpc('actv_mp_confirm_foreign_notice',[noticeGapAttempt.id,'93338903',1]),false,'A stale lookup cannot clear a later notice');
  assert.equal(await rpc('actv_mp_confirm_foreign_notice',[noticeGapAttempt.id,'93338904',2]),true);
  assert.equal((await rpc('actv_mp_attempt_state',[noticeGap.order_id])).dispatch_available,false,'Skipped notice generations remain uncertain');
  assert.equal(await rpc('actv_claim_mp_dispatch',[noticeGap.order_id,noticeGapAttempt.id,false]),false);
  await db.query("update actv_payments.orders set expires_at=now()-interval '10 minutes' where id=any($1::uuid[])",[[foreignOnly.order_id,noticeGap.order_id]]);
  assert.equal(await rpc('actv_close_expired_mp_orders',[100]),1);
  assert.equal(await orderState(foreignOnly),'closed');assert.equal(await orderState(noticeGap),'pending');
  const originalReferenceOrder=await reserveRecovery('original-provider-reference');
  const originalReferenceAttempt=await rpc('actv_begin_mp_direct',[originalReferenceOrder.order_id]);
  const referenceArgs=[cashier,originalReferenceOrder.order_id,originalReferenceAttempt.id,'93338905',0,'Referencia original verificada'];
  await assert.rejects(rpc('actv_queue_mp_verified_reference',[randomUUID(),...referenceArgs.slice(1)]),{code:'42501'});
  assert.equal(await rpc('actv_queue_mp_verified_reference',[...referenceArgs.slice(0,4),1,referenceArgs[5]]),false);
  assert.equal(await rpc('actv_queue_mp_verified_reference',referenceArgs),true);
  assert.equal(await rpc('actv_queue_mp_verified_reference',referenceArgs),true,'Exact recovery replay leaves one notice');
  assert.equal(await rpc('actv_queue_mp_verified_reference',[...referenceArgs.slice(0,3),'93338906',0,referenceArgs[5]]),false);
  await rpc('actv_record_mp_direct_notice',[originalReferenceAttempt.id,'93338906',false]);
  assert.equal(await rpc('actv_queue_mp_verified_reference',referenceArgs),false,'A competing notice must be reconciled first');
  assert.equal(await rpc('actv_mp_confirm_foreign_notice',[originalReferenceAttempt.id,'93338906',2]),true);
  assert.equal(await rpc('actv_queue_mp_verified_reference',referenceArgs),false,'An obsolete recovery snapshot cannot requeue');
  assert.equal(await rpc('actv_queue_mp_verified_reference',[...referenceArgs.slice(0,4),2,referenceArgs[5]]),true,'The original audit survives and allows freshly verified requeue');
  assert.equal(await rpc('actv_queue_mp_verified_reference',[...referenceArgs.slice(0,4),2,referenceArgs[5]]),true);
  const verifiedReference=await rpc('actv_claim_mp_direct',[originalReferenceOrder.order_id,false]);
  assert.equal(verifiedReference.id,originalReferenceAttempt.id);assert.equal(verifiedReference.notice_payment_id,'93338905');
  const recoveredOriginal=await rpc('actv_apply_mp_direct',[originalReferenceAttempt.id,'93338905','captured',0,0,verifiedReference.notice_version]);
  assert.equal(recoveredOriginal.registrations.length,1);
  assert.deepEqual((await rpc('actv_apply_mp_direct',[originalReferenceAttempt.id,'93338905','captured',0,0,verifiedReference.notice_version])).registrations,recoveredOriginal.registrations);
  assert.equal(await rpc('actv_queue_mp_verified_reference',referenceArgs),true);
  assert.equal((await db.query('select count(*)::int n from actv_payments.mp_reference_recovery where attempt_id=$1',[originalReferenceAttempt.id])).rows[0].n,1);
  console.log('[payment-recovery] Verified foreign notice sequences and audited original provider reference preserve exactly one attempt and fulfillment');
  const sellerB = 'acct_stagingsecond';
  await db.query('insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values($1,false,$2,true)',[secondOrganizer,sellerB]);
  const pausedRace = await event(150);
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1',[pausedRace]);
  const blockedArgs = n=>[pausedRace,randomUUID(),JSON.stringify([buyer]),`pricing-${n}@example.invalid`,mpCollector,false];
  const firstArgs=blockedArgs(0);
  let firstBlocked;
  for(let i=0;i<3;i++){
    const order=await rpc('actv_reserve_mp_direct',i===0?firstArgs:blockedArgs(i));
    firstBlocked??=order.order_id;
    const attempt=await rpc('actv_prepare_mp_direct',[order.order_id]);
    assert.equal(await rpc('actv_claim_mp_dispatch',[order.order_id,attempt.id,false]),true);
    assert.equal(await rpc('actv_note_mp_submission_outcome',[attempt.id,false,'provider_response_error',400,'bad_request',['10107']]),true);
    assert.equal(await rpc('actv_claim_mp_dispatch',[order.order_id,attempt.id,false]),false);
  }
  assert.equal((await rpc('actv_reserve_mp_direct',firstArgs)).order_id,firstBlocked);
  await assert.rejects(rpc('actv_reserve_mp_direct',blockedArgs(3)),{code:'PT429',message:'mp_sandbox_10107_cooldown'});
  assert.equal((await db.query('select count(*)::int n from actv_payments.orders where event_id=$1',[pausedRace])).rows[0].n,3);
  await db.query("update actv_payments.mercadopago_attempts set submission_observed_at=now()-interval '11 minutes' where order_id=$1",[firstBlocked]);
  assert.ok((await rpc('actv_reserve_mp_direct',blockedArgs(4))).order_id);

  // Two independent sellers, two simultaneous races, both gateways in flight.
  const dualRaces = await Promise.all([event(40),event(40,secondOrganizer)]);
  await db.query('update actv_payments.events set mercadopago_enabled=true,sandbox_fee_per_folio=1500 where event_id=any($1::uuid[])',[dualRaces]);
  const outcomes=await Promise.all(Array.from({length:8},async (_,n)=>{
    const index=n%2,race=dualRaces[index],account=index?sellerB:stripeAccount,collector=index?secondCollector:mpCollector;
    const email=`overlap-${n}@example.invalid`;
    if(n%4<2){
      const order=await rpc('actv_reserve_stripe_elements',[race,randomUUID(),JSON.stringify([buyer]),email,false]);
      assert.equal(order.account_id,account);
      const suffix='overlap'+n;
      await rpc('actv_attach_stripe_elements',[order.order_id,account,false,id('pi',suffix)]);
      const issued=await capture(order.order_id,suffix,{account,session:null});
      assert.deepEqual(await capture(order.order_id,suffix,{account,session:null}),issued);
      return issued;
    }
    const order=await rpc('actv_reserve_mp_direct',[race,randomUUID(),JSON.stringify([buyer]),email,collector,false]);
    assert.equal(order.mercadopago_collector_id,collector);
    const attempt=await rpc('actv_prepare_mp_direct',[order.order_id]);
    assert.equal(await rpc('actv_claim_mp_dispatch',[order.order_id,attempt.id,false]),true);
    const args=[attempt.id,String(900099000+n),'captured',0,1500,0];
    const issued=await rpc('actv_apply_mp_direct',args);
    assert.deepEqual(await rpc('actv_apply_mp_direct',args),issued);
    return issued;
  }));
  assert.ok(outcomes.every(o=>o.state==='issued'&&o.registrations.length===1));
  const split=(await db.query(`select count(distinct organizer_id)::int sellers,count(distinct payment_provider)::int providers,
    count(distinct (o.event_id,r.folio_asignado))::int folios,sum(o.application_fee_amount)::int fees
    from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id and c.amount=o.amount
    join actv_payments.items i on i.order_id=o.id join public.inscripciones r on r.actv_order_item_id=i.id
    where o.event_id=any($1::uuid[]) and not o.live_mode`,[dualRaces])).rows[0];
  assert.deepEqual(split,{sellers:2,providers:2,folios:8,fees:12000});
  console.log('[payment-isolation]',JSON.stringify(split));
  // Stress both integrated payment contracts with overlapping races and staff scans.
  for (const provider of ['stripe_elements', 'mercadopago_direct']) {
    const hotRace = await event(1200);
    const secondaryRace = await event(300,secondOrganizer);
    await db.query('update actv_payments.events set mercadopago_enabled=true,sandbox_fee_per_folio=1500 where event_id=any($1::uuid[])', [[hotRace,secondaryRace]]);
    const workflowTimes = { hot: [], secondary: [] };
    const lookupTimes = { hot: [], secondary: [] };
    let nextBuyer = 0;
    const start = performance.now();
    await Promise.all(Array.from({ length: 28 }, async () => {
      while (nextBuyer < 1500) {
        const number = ++nextBuyer;
        const bucket = number % 25 < 5 ? 'secondary' : 'hot';
        const stressRace = bucket === 'hot' ? hotRace : secondaryRace;
        const account=bucket==='hot'?stripeAccount:sellerB,collector=bucket==='hot'?mpCollector:secondCollector;
        const workflowStart = performance.now();
        const request = randomUUID();
        let issued;
        if (provider === 'stripe_elements') {
          const order = await rpc('actv_reserve_stripe_elements', [stressRace,request,JSON.stringify([buyer]),`stress-${number}@example.invalid`,false]);
          const suffix = 'stress' + number;
          await rpc('actv_attach_stripe_elements', [order.order_id,account,false,id('pi',suffix)]);
          issued = await capture(order.order_id,suffix,{ account,session:null });
          assert.equal(issued.state,'issued');
          if (number % 5 === 0) assert.deepEqual(await capture(order.order_id,suffix,{ account,session:null }),issued);
        } else {
          const order = await rpc('actv_reserve_mp_direct', [stressRace,request,JSON.stringify([buyer]),`stress-${number}@example.invalid`,collector,false]);
          const attempt = await rpc('actv_begin_mp_direct',[order.order_id]);
          assert.equal(attempt.send,true);
          const paymentId = String(700000000 + number);
          issued = await rpc('actv_apply_mp_direct',[attempt.id,paymentId,'captured',0,1500,0]);
          assert.equal(issued.state,'issued');
          if (number % 5 === 0) assert.deepEqual(await rpc('actv_apply_mp_direct',[attempt.id,paymentId,'captured',0,1500,0]),issued);
        }
        workflowTimes[bucket].push(performance.now()-workflowStart);
        if (number % 11 === 0) {
          assert.equal(issued.registrations.length,1);
          const registration = issued.registrations[0];
          const lookupStart = performance.now();
          const roster = await rpc('actv_operations_roster_scan', [stressRace,`ACTV1|${stressRace}|${registration.id}`,'all'],cashier);
          lookupTimes[bucket].push(performance.now()-lookupStart);
          assert.equal(Number(roster.total),1);
          assert.equal(roster.stats,null);
          assert.equal(roster.rows[0].id,registration.id);
          assert.equal(roster.rows[0].folio_asignado,registration.folio_asignado);
        }
      }
    }));
    const summary = (await db.query(`select r.evento_id, count(*)::int as registrations,
      count(distinct r.folio_asignado)::int as folios,
      count(*) filter (where c.order_id is null or c.amount<>o.amount)::int as unfunded
      from inscripciones r join actv_payments.items i on i.id=r.actv_order_item_id
      join actv_payments.orders o on o.id=i.order_id left join actv_payments.captures c on c.order_id=o.id
      where r.evento_id=any($1::uuid[]) group by r.evento_id`, [[hotRace,secondaryRace]])).rows;
    const expected = { hot: { race: hotRace, buyers: 1200 }, secondary: { race: secondaryRace, buyers: 300 } };
    const eventMetrics = Object.entries(expected).map(([bucket,{ race,buyers }]) => {
      assert.deepEqual(summary.find(row => row.evento_id===race),{ evento_id:race, registrations:buyers,folios:buyers,unfunded:0 });
      assert.equal(workflowTimes[bucket].length,buyers);
      assert.ok(lookupTimes[bucket].length>0);
      return { event:bucket,buyers,staffScans:lookupTimes[bucket].length,
        p95WorkflowMs:percentile(workflowTimes[bucket],0.95),
        p50StaffScanMs:percentile(lookupTimes[bucket],0.50),p95StaffScanMs:percentile(lookupTimes[bucket],0.95),
        p99StaffScanMs:percentile(lookupTimes[bucket],0.99) };
    });
    console.log(JSON.stringify({ provider, events:eventMetrics, registrations:1500,folios:1500,unfunded:0,
      duplicateConfirmations:300,parallelBuyers:28,seconds:Number(((performance.now()-start)/1000).toFixed(2)) }));
  }
  const mp = await mpStart(mpRequest);
  assert.equal(mp.provider,'mercadopago');
  assert.equal(mp.mercadopago_collector_id,mpCollector);
  assert.equal(mp.amount,50000);
  assert.equal(mp.application_fee_amount,1500);
  assert.equal((await mpStart(mpRequest)).order_id,mp.order_id);
  await assert.rejects(online(multigatewayRace,mpRequest),{code:'23514'});
  await assert.rejects(rpc('actv_attach_provider',[mp.order_id,null,false,id('cs','wrong'),null]),/Stripe incompatible/);
  await assert.rejects(rpc('actv_confirm_mercadopago', [
    mp.order_id,false,mpCollector,mpPreference,mpPaymentId,50000,'MXN',
  ]),{code:'23514'});
  const mpClaims = await Promise.all(Array.from({length:8},()=>rpc('actv_claim_mercadopago_preference', [
    mp.order_id,false,mpCollector,
  ])));
  assert.equal(mpClaims.filter(Boolean).length,1);
  const mpClaim = mpClaims.find(Boolean);
  await assert.rejects(rpc('actv_attach_mercadopago_preference', [
    mp.order_id,false,mpCollector,mpPreference,randomUUID(),
  ]),{code:'23514'});
  const mpBound = await rpc('actv_attach_mercadopago_preference',[
    mp.order_id,false,mpCollector,mpPreference,mpClaim,
  ]);
  assert.equal(mpBound.provider_preference_id,mpPreference);
  const mpConfirm = (amount=50000,mode=false) => rpc('actv_confirm_mercadopago', [
    mp.order_id,mode,mpCollector,mpPreference,mpPaymentId,amount,'MXN',
  ]);
  await assert.rejects(mpConfirm(49500),{code:'23514'});
  await assert.rejects(mpConfirm(50000,true),{code:'23514'});
  const confirmations = await Promise.all(Array.from({length:8},()=>mpConfirm()));
  assert.ok(confirmations.every(confirm => confirm.registrations.length===1 && confirm.registrations[0].folio_asignado==='001'));
  const stripeRequest = randomUUID();
  await assert.rejects(online(multigatewayRace,stripeRequest),/Canal no disponible|otro proveedor/);
  // A separate grandfathered dual race still rejects cross-provider reuse of the same key.
  const legacyDual = await event(2);
  await db.query('update actv_payments.events set mercadopago_enabled=true where event_id=$1',[legacyDual]);
  const stripeAlternative = await online(legacyDual,stripeRequest);
  await assert.rejects(rpc('actv_create_mercadopago_order',[legacyDual,stripeRequest,JSON.stringify([buyer]),'buyer-'+stripeRequest+'@example.invalid',false]),{code:'23514'});
  await rpc('actv_attach_provider',[stripeAlternative.order_id,stripeAccount,false,id('cs','mpalt'),null]);
  assert.equal((await capture(stripeAlternative.order_id,'mpalt')).registrations[0].folio_asignado,'001');
  const reversal = (state,amount) => rpc('actv_record_mercadopago_reversal',[
    mp.order_id,false,mpCollector,mpPreference,mpPaymentId,state,amount,
  ]);
  assert.equal((await reversal('approved',10000)).state,'review');
  assert.deepEqual((await mpConfirm()).registrations,[]);
  assert.equal((await reversal('refunded',50000)).state,'voided');
  assert.equal((await reversal('approved',10000)).state,'voided');
  assert.deepEqual((await mpConfirm()).registrations,[]);
  const reversedBeforeApproval = await mpStart(randomUUID());
  const reversedPreference = mpCollector+'-actv-staging-reversed';
  const secondClaim = await rpc('actv_claim_mercadopago_preference',[reversedBeforeApproval.order_id,false,mpCollector]);
  await rpc('actv_attach_mercadopago_preference',[
    reversedBeforeApproval.order_id,false,mpCollector,reversedPreference,secondClaim,
  ]);
  assert.equal((await rpc('actv_record_mercadopago_reversal',[
    reversedBeforeApproval.order_id,false,mpCollector,reversedPreference,mpReversedId,'charged_back',0,
  ])).state,'review');
  assert.deepEqual((await rpc('actv_confirm_mercadopago',[
    reversedBeforeApproval.order_id,false,mpCollector,reversedPreference,mpReversedId,50000,'mxn',
  ])).registrations,[]);
  const dateInMatamoros = (await db.query("select (now() at time zone 'America/Matamoros')::date::text as day")).rows[0].day;
  const mpReport = await rpc('actv_list_admin_payments',[
    cashier,false,dateInMatamoros,dateInMatamoros,null,null,mpPaymentId,0,
  ]);
  assert.equal(mpReport.rows.length,1);
  assert.equal(mpReport.rows[0].provider,'mercadopago');
  assert.equal(mpReport.rows[0].refunded,50000);
  const mpDetail = await rpc('actv_admin_payment',[cashier,false,mp.order_id]);
  assert.equal(mpDetail.provider,'mercadopago');
  assert.equal(mpDetail.account_id,null);
  assert.deepEqual(mpDetail.adjustments.map(({amount})=>amount).sort((a,b)=>a-b),[10000,40000]);
  await assert.rejects(rpc('actv_create_mercadopago_order', [
    multigatewayRace,randomUUID(),JSON.stringify([buyer]),'buyer@example.invalid',false,
  ],cashier),{code:'42501'});

  const retryId = id('evt','lease-first');
  const directId = id('evt','lease-second');
  for (const [account, mode, eventId] of [
    [stripeAccount, false, retryId],
    [stripeAccount, false, directId],
    ['acct_livefixture', true, retryId],
  ]) {
    await rpc('actv_record_stripe_event', [account,mode,eventId,'account.updated',account,null]);
  }
  await db.query("update actv_payments.provider_events set retry_after=now()-interval '1 minute' where event_id=$1",[retryId]);
  const transaction = await db.connect();
  try {
    await transaction.query('begin');
    await transaction.query('set local role service_role');
    const firstClaim = (await transaction.query('select public.actv_claim_stripe_event_retry(false) as claim')).rows[0].claim;
    assert.equal(firstClaim.event_id,retryId);
    const parallelClaim = await rpc('actv_claim_stripe_event_retry',[false]);
    assert.equal(parallelClaim.event_id,directId);
    assert.equal(await rpc('actv_claim_stripe_event_retry',[false]),null);
    assert.equal((await rpc('actv_claim_stripe_event_retry',[true])).account_id,'acct_livefixture');
    await transaction.query('commit');

    await rpc('actv_finish_stripe_event',[stripeAccount,false,directId]);
    assert.equal(await rpc('actv_claim_received_stripe_event',[false,stripeAccount,directId]),null);
    assert.equal(await rpc('actv_finish_stripe_event_retry',[stripeAccount,false,directId,parallelClaim.lease,null]),true);
    assert.equal(await rpc('actv_finish_stripe_event_retry',[stripeAccount,false,directId,parallelClaim.lease,'late_failure']),false);
    assert.equal(await rpc('actv_finish_stripe_event_with_reference',[stripeAccount,false,retryId,firstClaim.lease,'temporary_failure','req_TestFailure']),true);
    assert.equal(await rpc('actv_claim_stripe_event_retry',[false]),null);
    await db.query("update actv_payments.provider_events set retry_after=now()-interval '1 second' where event_id=$1 and not live_mode",[retryId]);
    const secondClaim = await rpc('actv_claim_stripe_event_retry',[false]);
    assert.equal(secondClaim.event_id,retryId);
    assert.notEqual(secondClaim.lease,firstClaim.lease);
    assert.equal(await rpc('actv_finish_stripe_event_with_reference',[stripeAccount,false,retryId,firstClaim.lease,'stale_failure','req_Stale']),false);
    assert.equal((await db.query('select last_provider_request_id from actv_payments.provider_events where account_id=$1 and event_id=$2 and not live_mode',
      [stripeAccount,retryId])).rows[0].last_provider_request_id,'req_TestFailure');
    assert.equal(await rpc('actv_finish_stripe_event_retry',[stripeAccount,false,retryId,firstClaim.lease,null]),false);
    assert.equal(await rpc('actv_finish_stripe_event_retry',[stripeAccount,false,retryId,secondClaim.lease,null]),true);
    await assert.rejects(rpc('actv_claim_stripe_event_retry',[false],cashier),{code:'42501'});
  } catch (error) {
    await transaction.query('rollback');
    throw error;
  } finally {
    transaction.release();
  }
  // Simultaneous signed deliveries grant one worker the lease on the stored payload.
  const notice = [stripeAccount,false,'evt_local_lease','account.updated',stripeAccount,null];
  const receives = await Promise.all(Array.from({length:8},()=>rpc('actv_receive_stripe_event',notice)));
  const stripeClaims = receives.filter(r=>r.claim).map(r=>r.claim);
  assert.equal(stripeClaims.length,1);
  assert.equal(stripeClaims[0].event_id,notice[2]);
  assert.equal(await rpc('actv_finish_stripe_event_retry',[...notice.slice(0,3),randomUUID(),null]),false);
  assert.equal(await rpc('actv_finish_stripe_event_retry',[...notice.slice(0,3),stripeClaims[0].lease,null]),true);
  assert.equal((await rpc('actv_receive_stripe_event',notice)).processed,true);
  const large = process.argv.includes('--scale');
  // Same provider identifiers may legitimately exist in two different environments.
  // Never exercise the live-shaped queue outside this rollback-only fixture.
  const isolation = await db.connect();
  try {
    await isolation.query('begin');
    const id = '900012347654321';
    await isolation.query("select public.actv_queue_mp_chargeback($1,'555','111')",[id]);
    await isolation.query("select public.actv_queue_mp_chargeback_mode(true,$1,'666','222')",[id]);
    await isolation.query("select public.actv_queue_mp_chargeback_mode(true,$1,'666','222')",[id]);
    const cases = await isolation.query(`select live_mode, collector_hint, payment_hint, version::int
      from actv_payments.mercadopago_chargebacks where case_id=$1 order by live_mode`,[id]);
    assert.deepEqual(cases.rows,[
      {live_mode:false,collector_hint:'111',payment_hint:'555',version:1},
      {live_mode:true,collector_hint:'222',payment_hint:'666',version:2},
    ]);
    const claimed = (await isolation.query('select public.actv_claim_mp_chargeback_mode(true) job')).rows[0].job;
    assert.equal(claimed.case_id,id);
    assert.equal(claimed.order_id,null);
    assert.equal((await isolation.query('select attempts from actv_payments.mercadopago_chargebacks where not live_mode and case_id=$1',[id])).rows[0].attempts,0);
    const permissions = await isolation.query(`select proname from pg_proc where pronamespace='public'::regnamespace
      and proname ~ '^actv_.*mp_.*(_mode|settlement)$' and
      (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute')
        or not has_function_privilege('service_role',oid,'execute'))`);
    assert.deepEqual(permissions.rows,[]);
    assert.equal((await isolation.query(`select relrowsecurity and not has_table_privilege('authenticated',oid,'select')
      and not has_table_privilege('anon',oid,'select') and not has_table_privilege('service_role',oid,'update')
      safe from pg_class where oid='actv_payments.mp_settlements'::regclass`)).rows[0].safe,true);
  } finally {
    await isolation.query('rollback');
    isolation.release();
  }
  await ownershipMatrix({db,event,buyer,rpc,cashier,large});
  const isolate = large && process.argv.includes('--isolate-scans');
  const buyers = isolate ? new pg.Pool({connectionString: dbAddress.href, max:28}) : db;
  const staff = isolate ? new pg.Pool({connectionString: dbAddress.href, max:4}) : db;
  try {
    const queue = transactionQueue(32);
    const fair = !isolate && !process.argv.includes('--fifo');
    const checkout = (name, args) => fair
      ? queue.sale(at => rpc(name, args, 'service_role', buyers, undefined, at))
      : rpc(name, args, 'service_role', buyers);
    const scan = (args, actor, waits) => fair
      ? queue.scan(at => rpc('actv_operations_roster_scan', args, actor, staff, waits, at))
      : rpc('actv_operations_roster_scan', args, actor, staff, waits);
    await simultaneousRaces({db,event,buyer,id,rpc:checkout,percentile,large,scan,
      poolMode: isolate ? '28+4' : fair ? '32 shared weighted' : '32 shared'});
  } finally {
    if (isolate) await Promise.all([buyers.end(),staff.end()]);
  }
  await db.query(await readFile(new URL('./registration-totals.sql', import.meta.url), 'utf8'));
  await verifyDisputeCustody();
  // Independent oracle after races, expiry, replay and refund workloads.
  const mismatch = await db.query(`
    with counted as (
      select evento_id as event_id,count(*) as n from public.inscripciones
      where evento_id is not null group by evento_id
    ), held as (
      select event_id,sum(item_count) as n from actv_payments.orders
      where state='pending' and expires_at>now() group by event_id
    )
    select e.id from public.eventos e
      left join counted c on e.id=c.event_id
      left join held h on e.id=h.event_id
      left join actv_payments.registration_totals t on t.event_id=e.id
    where coalesce(t.registered,0)<>coalesce(c.n,0)
       or actv_payments.used(e.id)<>coalesce(c.n,0)+coalesce(h.n,0)
          - (select count(*) from actv_payments.chargeback_entries d where d.event_id=e.id and d.outcome='released')`);
  assert.equal(mismatch.rowCount,0,'Capacity disagrees with registrations plus active holds');
  console.log('[capacity] zero differences across all races, historical rows and active holds');
  console.log(JSON.stringify({ profile:'Local PostgreSQL staging with synthetic provider proof',
    buyers:1500,submissionsInParallel:28,duplicateDeliveries:300,lastPlaceConcurrentAttempts:20,
    ...snapshot,loadSeconds:Number(loadSeconds.toFixed(2)),ordersPerSecond:Number((1500/loadSeconds).toFixed(2)),
    p95ConfirmationRpcMs:dbP95,p95CompleteFixtureWorkflowMs:percentile(responseTimes,0.95),
    elapsedSeconds:Number(((performance.now()-started)/1000).toFixed(2)) }, null, 2));
} finally {
  await db.end();
}
