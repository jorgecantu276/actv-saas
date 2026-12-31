// Run after staging-payments.mjs in the same disposable PostgreSQL fixture.
// This checks actual portal RPC permissions, not full production-schema parity.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const address = new URL(process.env.ACTV_STAGING_DB ?? 'postgresql://postgres@127.0.0.1:55432/actv_payment_staging');
if (!['127.0.0.1', 'localhost'].includes(address.hostname) || address.pathname !== '/actv_payment_staging') {
  throw new Error('Portal contracts require an isolated local actv_payment_staging database.');
}
const db = new pg.Pool({ connectionString: address.href, max: 4 });
const suffix = randomUUID().replaceAll('-', '');
const owner = randomUUID();
const outsider = randomUUID();
const runner = randomUUID();
const unverified = randomUUID();
const paymentManager = randomUUID();
const email = `runner-${suffix}@example.invalid`;
let assertions = 0;

async function rpc(name, parameters, actor) {
  const client = await db.connect();
  try {
    await client.query('begin');
    if (actor === 'service_role' || actor === 'anon') {
      await client.query(`set local role ${actor}`);
    } else {
      await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claim.sub', $1, true)", [actor]);
    }
    // Function names are literals in this file, never supplied externally.
    const placeholders = parameters.map((_, index) => '$' + (index + 1)).join(',');
    const result = (await client.query(`select public.${name}(${placeholders}) as value`, parameters)).rows[0].value;
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

async function denied(name, parameters, actor, code = '42501') {
  await assert.rejects(rpc(name, parameters, actor), { code });
  assertions++;
}

try {
  assert.equal((await db.query('select current_database() as name')).rows[0].name, 'actv_payment_staging');
  await db.query(`insert into auth.users(id,email,email_confirmed_at) values
    ($1,$2,now()), ($3,$4,now()), ($5,$6,now()), ($7,$6,null), ($8,$9,now())`,
  [owner, `organizer-${suffix}@example.invalid`, outsider, `outsider-${suffix}@example.invalid`, runner, email, unverified,
    paymentManager, `manager-${suffix}@example.invalid`]);
  await db.query("insert into public.perfiles(id,email,rol,eventos_asignados) values($1,$2,'Administrador','{}')",
    [paymentManager,`manager-${suffix}@example.invalid`]);
  await db.query("insert into actv_payments.staff(user_id,role,all_events) values($1,'manager',true)",[paymentManager]);

  await denied('actv_organizer_signup', ['Unverified organizer'], unverified);
  await denied('actv_runner_dashboard', [], 'anon');
  const apply = user => rpc('actv_organizer_signup',['Synthetic portal organizer'], user);
  const ownerEmail = 'organizer-'+suffix+'@example.invalid';
  const [pending,same] = await Promise.all([apply(owner),apply(owner)]);
  assert.equal(pending.status,'pending');
  assert.deepEqual(pending,same);
  assert.equal((await rpc('actv_organizer_events',[],owner)).organizer_id,null);
  await denied('actv_organizer_applications',[0],owner);
  await denied('actv_organizer_applications',[0],'anon');
  const review = [pending.request_id,true,ownerEmail];
  await denied('actv_review_organizer',review,owner);
  await denied('actv_review_organizer',review,outsider);
  await denied('actv_review_organizer',[pending.request_id,true,'other@example.invalid'],paymentManager,'PT409');
  const self = await apply(paymentManager);
  await denied('actv_review_organizer',[self.request_id,true,'manager-'+suffix+'@example.invalid'],paymentManager);
  const rejected = await apply(outsider);
  assert.equal((await rpc('actv_review_organizer',[rejected.request_id,false,''],paymentManager)).status,'declined');
  assert.equal((await rpc('actv_organizer_events',[],outsider)).application.status,'declined');
  assert.notEqual((await apply(outsider)).request_id,rejected.request_id);
  const queue = await rpc('actv_organizer_applications',[0],paymentManager);
  assert.equal(queue.find(item=>item.id===pending.request_id).email,ownerEmail);
  const decisions=await Promise.all([1,2].map(()=>rpc('actv_review_organizer',review,paymentManager)));
  assert.deepEqual(decisions,[{status:'approved'},{status:'approved'}]);
  assert.equal((await db.query('select count(*)::int n from actv_payments.members where user_id=$1',[owner])).rows[0].n,1);
  await denied('actv_review_organizer',[pending.request_id,false,''],paymentManager,'PT409');
  assertions+=10;
  const organizer = await rpc('actv_organizer_signup', ['Synthetic portal organizer'], owner);
  assert.deepEqual(await rpc('actv_organizer_signup', ['Synthetic portal organizer'], owner), organizer);
  assert.equal(await rpc('actv_is_payment_staff', [], owner), false);
  assertions += 2;

  const day = (await db.query("select ((now() at time zone 'America/Matamoros')::date+1)::text as day")).rows[0].day;
  const raceInput = [randomUUID(), { organizer_id: organizer.organizer_id, name: 'Synthetic portal race', date: day, slug: 'portal-' + suffix,
    price: 500, package_name: 'Individual', capacity: 10, distance: '5K', description: '',
    live_mode: false, online_enabled: false, folio_start: 1 }];
  const race = await rpc('actv_operations_save_event', raceInput, owner);
  await denied('actv_create_organizer_event', ['Retired implicit-mode writer', day, 'retired-' + suffix, 50000, 10, '5K'], owner);
  await denied('actv_operations_save_event', [randomUUID(), { ...raceInput[1], slug: 'unverified-new-' + suffix }], unverified);
  const detail = await rpc('actv_organizer_event_detail', [race.event_id], owner);
  await denied('actv_organizer_payment_status',[race.event_id],outsider);
  const gateway = await rpc('actv_organizer_payment_status',[race.event_id],owner);
  assert.deepEqual(Object.keys(gateway).sort(),['is_payment_owner','live_mode','online_enabled','provider','provider_locked','ready']);
  assert.equal(gateway.is_payment_owner,true);
  assert.equal(gateway.provider_locked,false);
  assert.equal((await rpc('actv_organizer_payment_status',[race.event_id],paymentManager)).is_payment_owner,false);
  await denied('actv_preview_organizer_payment_provider',[race.event_id,'stripe'],paymentManager);
  assert.equal(detail.event_id, race.event_id);
  assert.equal(detail.distance, '5K');
  assert.equal(detail.capacity, 10);
  assert.equal((await rpc('actv_organizer_events', [], owner)).events.some(event => event.event_id === race.event_id), true);
  assert.deepEqual((await rpc('actv_organizer_events', [], outsider)).events, []);
  assertions += 5;
  await denied('actv_organizer_event_detail', [race.event_id], outsider);
  await denied('actv_organizer_event_detail', [race.event_id], 'anon');
  await denied('actv_organizer_attendance', [race.event_id], outsider);
  await denied('actv_create_organizer_event', ['Unverified race', day, 'unverified-' + suffix, 50000, 10, '5K'], unverified);

  const account = 'acct_portal' + suffix;
  await db.query('insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values($1,false,$2,true)', [organizer.organizer_id, account]);
  await db.query('update actv_payments.events set online_enabled=true,sandbox_fee_per_folio=1500 where event_id=$1', [race.event_id]);
  const participant = { nombre: 'Synthetic', apellido: 'Runner', telefono: '8685550100', telefono_emergencia: '8685550101', talla_playera: 'M', package: 1 };
  const order = await rpc('actv_create_order', [race.event_id, randomUUID(), 'online', JSON.stringify([
    participant, { ...participant, nombre: 'Companion' }, { ...participant, nombre: 'Third runner' },
  ]), null, false, email.toUpperCase(), false], 'service_role');
  assert.equal(order.amount,150000);
  assert.equal(order.application_fee_amount,4500);
  await rpc('actv_attach_provider', [order.order_id, account, false, 'cs_portal' + suffix, 'pi_portal' + suffix], 'service_role');
  await rpc('actv_confirm_stripe', [order.order_id, account, false, 'pi_portal' + suffix, 150000, 'mxn', 'cs_portal' + suffix, 'ch_portal' + suffix], 'service_role');

  assert.deepEqual((await rpc('actv_runner_dashboard', [], runner)).registrations, []);
  await rpc('actv_claim_online_order', [order.order_id, order.status_token], runner);
  const bought = await rpc('actv_runner_dashboard', [], runner);
  assert.equal(bought.registrations.length, 3);
  assert.equal(bought.attended_count, 0);
  assert.equal(bought.registrations.every(entry => !entry.personal && !entry.attended), true);
  assert.equal(bought.registrations.every(entry => !('registration_id' in entry)), true);
  assert.equal(bought.registrations.every(entry => !('pass' in entry)), true);
  assert.deepEqual((await rpc('actv_runner_dashboard', [], outsider)).registrations, []);
  assert.deepEqual((await rpc('actv_runner_dashboard', [], unverified)).registrations, []);
  assertions += 7;

  const folio = bought.registrations[0].folio;
  await denied('actv_claim_runner_folio', [race.event_id, folio], unverified);
  await denied('actv_claim_runner_folio', [race.event_id, folio], outsider);
  await denied('actv_claim_runner_folio', [race.event_id, folio], runner);
  const roster = await rpc('actv_organizer_attendance', [race.event_id], owner);
  const organizerRow = roster.registrations.find(entry => entry.folio === folio);
  assert.deepEqual(Object.keys(organizerRow).sort(), ['attended','can_mark_attendance','folio','name','package','registration_id','shirt_size']);
  const registration = organizerRow.registration_id;
  assertions++;
  const token = randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
  await rpc('actv_create_participant_invitation', [registration,email,randomUUID(),token,'Verified purchase contact for synthetic runner','buyer_contact'],runner);
  assert.equal((await rpc('actv_accept_participant_invitation',[token],runner)).registration_id,registration);
  assert.equal((await rpc('actv_accept_participant_invitation',[token],runner)).registration_id,registration);
  assertions += 2;
  await denied('actv_record_attendance', [race.event_id, registration], outsider);
  await denied('actv_record_attendance', [race.event_id, registration], owner, 'P0002');
  const linked = await rpc('actv_runner_dashboard', [], runner);
  assert.equal(linked.attended_count, 0);
  const personal = linked.registrations.find(entry => entry.personal);
  assert.equal(personal.pass.qr, 'ACTV1|' + race.event_id + '|' + registration);
  assert.equal(personal.pass.shirt_size, 'M');
  assert.equal(linked.registrations.filter(entry => entry.pass).length, 1);
  assertions += 4;

  // Simulate the actual event day without changing the machine clock.
  await db.query("update public.eventos set fecha=(now() at time zone 'America/Matamoros')::date where id=$1", [race.event_id]);
  assert.equal(await rpc('actv_record_attendance', [race.event_id, registration], owner), true);
  assert.equal(await rpc('actv_record_attendance', [race.event_id, registration], owner), true);
  const attended = await rpc('actv_runner_dashboard', [], runner);
  assert.equal(attended.attended_count, 1);
  assert.equal(attended.registrations.filter(entry => entry.personal && entry.attended).length, 1);
  assert.equal(attended.registrations.every(entry => !('pass' in entry)), true);
  assert.equal((await db.query('select count(*)::int as count from actv_payments.attendance where registration_id=$1', [registration])).rows[0].count, 1);
  assert.deepEqual((await rpc('actv_runner_dashboard', [], outsider)).registrations, []);
  assertions += 7;

  // Real candidate RPCs use the same verified personal attendance and hide
  // companion folios, private profile data and unauthorized reactions.
  const socialArgs = name => [name, 'Synthetic athlete', true, true, null, 'Synthetic club', 'Next 5K', true, 'salida'];
  await denied('actv_runner_community', [''], 'anon');
  const athleteProfile = await rpc('actv_save_runner_network_profile', socialArgs('Verified runner'), runner);
  const socialOutsider = await rpc('actv_save_runner_network_profile', socialArgs('Social runner'), outsider);
  assert.equal(socialOutsider.discoverable, true);
  const achievementSlug = await rpc('actv_publish_achievement', [race.event_id, folio], runner);
  const published = await rpc('actv_public_runner_profile', [athleteProfile.slug], 'anon');
  assert.equal(published.achievements.length, 1);
  assert.equal(published.achievements[0].slug, achievementSlug);
  assert.deepEqual(Object.keys(published.achievements[0]).sort(), ['event_date','event_name','kudos','slug']);
  await denied('actv_runner_club_feed', ['Synthetic club'], 'anon');
  const clubFeed = await rpc('actv_runner_club_feed', ['synthetic CLUB'], outsider);
  assert.equal(clubFeed.length, 1);
  assert.equal(clubFeed[0].achievement_slug, achievementSlug);
  assert.deepEqual(Object.keys(clubFeed[0]).sort(), ['achievement_slug','club_name','display_name','event_date','event_name','kudos','liked','photo_jpeg','slug']);
  assert.deepEqual(await rpc('actv_runner_club_feed', ['Synthetic'], outsider), []);
  assert.deepEqual(await rpc('actv_runner_club_feed', ['Synthetic club'], unverified), []);
  await rpc('actv_save_runner_network_profile', ['Verified runner','',true,true,null,'Synthetic club','Next 5K',false,'salida'], runner);
  assert.deepEqual(await rpc('actv_runner_club_feed', ['Synthetic club'], outsider), []);
  await rpc('actv_save_runner_network_profile', ['Verified runner','',true,false,null,'Synthetic club','Next 5K',true,'salida'], runner);
  assert.deepEqual(await rpc('actv_runner_club_feed', ['Synthetic club'], outsider), []);
  await rpc('actv_save_runner_network_profile', socialArgs('Verified runner'), runner);
  // Seed a disposable larger club using already issued synthetic registrations.
  // Roll it back so the attendee, finance and capacity contracts below see
  // exactly their original state.
  const clubClient = await db.connect();
  try {
    await clubClient.query('begin');
    const entries = (await clubClient.query(`
      select r.id,r.evento_id,gen_random_uuid() as user_id
      from public.inscripciones r join actv_payments.events e on e.event_id=r.evento_id
      where r.folio_asignado is not null and not exists(select 1 from actv_payments.runner_entries own where own.registration_id=r.id)
      order by r.id limit 21`)).rows;
    assert.equal(entries.length,21);
    for (const [index,entry] of entries.entries()) {
      await clubClient.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',
        [entry.user_id,'club-feed-'+index+'-'+suffix+'@example.invalid']);
      await clubClient.query(`insert into actv_payments.runner_social_profiles(user_id,display_name,public_slug,share_achievements,club_name,discoverable)
        values($1,$2,replace(gen_random_uuid()::text,'-',''),true,'Synthetic bounded club',true)`,[entry.user_id,'Club athlete '+index]);
      await clubClient.query(`insert into actv_payments.runner_entries(registration_id,event_id,user_id,achievement_slug)
        values($1,$2,$3,replace(gen_random_uuid()::text,'-',''))`,[entry.id,entry.evento_id,entry.user_id]);
      await clubClient.query(`insert into actv_payments.attendance_state(registration_id,present) values($1,true)
        on conflict(registration_id) do update set present=true`,[entry.id]);
    }
    await clubClient.query('set local role authenticated');
    await clubClient.query("select set_config('request.jwt.claim.sub',$1,true)", [outsider]);
    const capped = (await clubClient.query("select public.actv_runner_club_feed('Synthetic bounded club') as value")).rows[0].value;
    assert.equal(capped.length,20);
    assert.deepEqual(capped.map(item => [item.event_date,item.achievement_slug]),capped.map(item => [item.event_date,item.achievement_slug]).sort((a,b) => b[0].localeCompare(a[0])||a[1].localeCompare(b[1])));
  } finally {
    await clubClient.query('rollback');
    clubClient.release();
  }
  assert.equal((await rpc('actv_runner_follow', [athleteProfile.slug, true], outsider)).following, true);
  assert.equal((await rpc('actv_runner_community', [''], outsider)).feed.length, 1);
  assert.equal((await rpc('actv_runner_kudos', [athleteProfile.slug, achievementSlug, true], outsider)).count, 1);
  assert.equal((await rpc('actv_runner_kudos', [athleteProfile.slug, achievementSlug, true], outsider)).count, 1);
  assert.equal((await rpc('actv_runner_block', [socialOutsider.slug, true], runner)).blocked, true);
  await denied('actv_runner_follow', [athleteProfile.slug, true], outsider);
  await denied('actv_runner_kudos', [athleteProfile.slug, achievementSlug, true], outsider);
  assert.equal((await rpc('actv_runner_community', [''], outsider)).feed.length, 0);
  assert.deepEqual(await rpc('actv_runner_club_feed', ['Synthetic club'], outsider), []);
  await rpc('actv_runner_block', [socialOutsider.slug, false], runner);
  await rpc('actv_save_runner_network_profile', ['Verified runner','',false,false,null,'','',false,'salida'], runner);
  assert.equal(await rpc('actv_public_runner_profile', [athleteProfile.slug], 'anon'), null);
  assert.deepEqual(await rpc('actv_runner_club_feed', ['Synthetic club'], outsider), []);
  assert.equal(await rpc('actv_unpublish_achievement', [race.event_id, folio], runner), true);
  assertions += 24;

  // The attended participant is refunded, while the two companions retain
  // their folios. Provider replay and a subsequent dispute must not erase history.
  const refundDetail = await rpc('actv_participant_refund_detail',[order.order_id,null],paymentManager);
  const selected = refundDetail.items.find(item => item.registration_id===registration);
  assert.ok(selected);
  const originals = refundDetail.items.map(item => ({id:item.id,folio:item.folio,registration:item.registration_id}));
  const request = randomUUID();
  const refund = 're_Portal'+suffix;
  const refundArgs = [paymentManager,false,order.order_id,request,[selected.id],'Synthetic attended participant refund',true,true];
  await denied('actv_begin_participant_refund', [owner,...refundArgs.slice(1)],'service_role');
  const prepared = await rpc('actv_begin_participant_refund',refundArgs,'service_role');
  assert.equal(prepared.amount,50000);
  assert.equal(prepared.refund_application_fee,true);
  assert.equal((await rpc('actv_begin_participant_refund',refundArgs,'service_role')).id,request);
  await rpc('actv_record_participant_refund',[false,request,refund,'succeeded'],'service_role');
  await rpc('actv_record_participant_refund',[false,request,refund,'succeeded'],'service_role');
  const verifyResult = async (held) => {
    const financial = await rpc('actv_participant_refund_detail',[order.order_id,null],paymentManager);
    assert.equal(financial.financial.captured,150000);
    assert.equal(financial.financial.refunded,50000);
    assert.equal(financial.financial.hold,held);
    assert.deepEqual(financial.items.map(item => ({id:item.id,folio:item.folio,registration:item.registration_id})),originals);
    assert.ok(financial.items.every(item => item.eligible === (item.id!==selected.id)));
    const privateHistory = await rpc('actv_runner_dashboard',[],runner);
    assert.equal(privateHistory.attended_count,1);
    assert.equal(privateHistory.registrations.length,3);
    assert.equal(privateHistory.registrations.find(item => item.folio===folio).attended,true);
    assert.equal(privateHistory.registrations.find(item => item.folio===folio).entry_allowed,false);
    assert.equal(privateHistory.registrations.filter(item => item.entry_allowed).length,2);
    assert.deepEqual((await rpc('actv_runner_dashboard',[],outsider)).registrations,[]);
    assert.equal((await db.query('select actv_payments.used($1)::int as used',[race.event_id])).rows[0].used,3);
    assert.equal((await db.query('select count(*)::int as count from actv_payments.attendance where registration_id=$1',[registration])).rows[0].count,1);
    assertions+=13;
  };
  await verifyResult(false);
  const dispute = [account,false,'dp_Portal'+suffix,'dispute','pi_portal'+suffix,100000,'mxn'];
  await rpc('actv_record_adjustment',[...dispute,'needs_response'],'service_role');
  await rpc('actv_record_adjustment',[...dispute,'needs_response'],'service_role');
  await verifyResult(true);
  await rpc('actv_record_adjustment',[...dispute,'won'],'service_role');
  await rpc('actv_record_adjustment',[...dispute,'needs_response'],'service_role');
  await verifyResult(false);
  assertions+=6;

  const otherRace = await rpc('actv_operations_save_event', [randomUUID(), {
    ...raceInput[1], name: 'Other synthetic race', slug: 'other-' + suffix, distance: '10K',
  }], owner);
  await denied('actv_record_attendance', [otherRace.event_id, registration], owner, 'P0002');
  await db.query('delete from actv_payments.members where organizer_id=$1 and user_id=$2', [organizer.organizer_id, owner]);
  await denied('actv_organizer_event_detail', [race.event_id], owner);
  await denied('actv_organizer_attendance', [race.event_id], owner);
  await denied('actv_record_attendance', [race.event_id, registration], owner);

  console.log(JSON.stringify({ profile: 'Disposable local PostgreSQL portal contracts', assertions,
    checks: ['verified signup', 'organizer event isolation', 'runner ownership and privacy', 'attendance date and registration binding', 'idempotence', 'participant refund, dispute and private attended history', 'revocation'],
    fullProductionSchemaParity: false }, null, 2));
} finally {
  await db.end();
}
