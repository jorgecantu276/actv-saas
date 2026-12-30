import { approvedOrganizer } from '../portals/approved-organizer.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export async function verifyOperationsContracts(context,retained) {
  assert.equal(new URL(context.apiUrl).hostname,'127.0.0.1');
  const {db}=context,options={auth:{persistSession:false,autoRefreshToken:false}};
  const admin=createClient(context.apiUrl,context.serviceKey,options),factory=()=>createClient(context.apiUrl,context.anonKey,options);
  const owned=[];let assertions=0;
  const equal=(a,b)=>{assert.deepEqual(a,b);assertions++;};
  async function rpc(client,name,args={}){const {data,error}=await client.rpc(name,args);assert.equal(error,null,`${name}: ${error?.message}`);assertions++;return data;}
  async function deny(client,name,args={},code='42501'){const {error}=await client.rpc(name,args);assert(error,`Expected ${name} denial`);equal(error.code,code);}
  async function identity(label,role){const email=`ops-${label}-${randomUUID()}@example.invalid`,password='Synthetic-only-Aa1!-'+randomUUID();const {data,error}=await admin.auth.admin.createUser({email,password,email_confirm:true});assert.equal(error,null);const id=data.user.id;owned.push(id);if(role)await db.query('insert into actv_payments.staff(user_id,role,all_events) values($1,$2,$3)',[id,role,role==='manager']);const client=factory();equal((await client.auth.signInWithPassword({email,password})).error,null);return{id,client};}
  try {
    const manager=await identity('manager','manager'),cashier=await identity('cashier','cashier'),other=await identity('other','cashier'),organizer=await identity('organizer');
    const profile=await approvedOrganizer(organizer.client, manager.client, 'Synthetic operations organizer');
    await db.query('insert into actv_payments.staff_events(user_id,event_id) values($1,$2)',[cashier.id,retained.race]);
    equal((await rpc(cashier.client,'actv_operations_context')).manager,false);
    equal((await rpc(organizer.client,'actv_operations_context')).staff,false);
    await deny(factory(),'actv_operations_context');
    await deny(factory(),'actv_operations_events');
    const legacy=await rpc(cashier.client,'actv_operations_event',{p_event_id:retained.race});equal(legacy.id,retained.race);equal(legacy.can_sell,true);equal(legacy.can_manage,false);
    await deny(other.client,'actv_operations_event',{p_event_id:retained.race});
    const legacyRoster=await rpc(cashier.client,'actv_operations_roster',{p_event_id:retained.race,p_query:'00042',p_limit:1});
    equal(legacyRoster.rows.map(r=>r.id),[retained.registration]);equal(legacyRoster.rows[0].actv_eligible,null);equal(legacyRoster.rows[0].folio_asignado,'00042');
    await deny(other.client,'actv_operations_roster',{p_event_id:retained.race});
    await deny(organizer.client,'actv_operations_athletes');
    await deny(cashier.client,'actv_operations_events',{p_limit:101},'22023');
    await deny(cashier.client,'actv_operations_roster',{p_event_id:retained.race,p_offset:-1},'22023');
    const today=(await db.query("select (now() at time zone 'America/Matamoros')::date::text as value")).rows[0].value;
    const values={organizer_id:'00000000-0000-4000-8000-000000000ac7',name:'Synthetic operations race',date:today,distance:'5K',capacity:20,price:500,package_name:'General',live_mode:false,online_enabled:false,slug:'ops-'+randomUUID(),folio_start:500};
    const race=randomUUID();
    await deny(cashier.client,'actv_operations_save_event',{p_event_id:race,p_values:values});
    await deny(manager.client,'actv_operations_save_event',{p_event_id:race,p_values:{...values,live_mode:undefined}},'22023');
    await rpc(manager.client,'actv_operations_save_event',{p_event_id:race,p_values:values});
    equal((await rpc(manager.client,'actv_operations_event',{p_event_id:race})).live_mode,false);
    equal((await db.query('select organizer_id from actv_payments.events where event_id=$1',[race])).rows[0].organizer_id,'00000000-0000-4000-8000-000000000ac7');
    // Changing environment before obligations clears a reader from the old account.
    await db.query("update actv_payments.events set reader_id='tmr_syntheticold' where event_id=$1",[race]);
    await rpc(manager.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(manager.client,'actv_operations_event',{p_event_id:race})).edit_revision,
      p_event_id:race,p_values:{...values,live_mode:true}});
    equal((await db.query('select reader_id from actv_payments.events where event_id=$1',[race])).rows[0].reader_id,null);
    await deny(manager.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(manager.client,'actv_operations_event',{p_event_id:race})).edit_revision,
      p_event_id:race,p_values:{...values,live_mode:true,online_enabled:true}},'23514');
    await rpc(manager.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(manager.client,'actv_operations_event',{p_event_id:race})).edit_revision,
      p_event_id:race,p_values:values});
    await db.query('insert into actv_payments.staff_events(user_id,event_id) values($1,$2)',[cashier.id,race]);
    const athletes=Array.from({length:3},()=>randomUUID());
    const phones=['8685550100','+52 (868) 555-0100','+1 868-555-0100'];
    for(let n=0;n<athletes.length;n++)await db.query(`insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
      values($1,$2,'Snapshot roster',$3,'8685550101','M')`,[athletes[n],`Ops participant ${n}`,phones[n]]);
    const order=await rpc(cashier.client,'actv_create_staff_order',{p_event_id:race,p_request_id:randomUUID(),p_channel:'cash',p_relay:false,p_items:athletes.map(athlete_id=>({athlete_id,package:1}))});
    const capacity=async()=> (await rpc(cashier.client,'actv_operations_events',{p_limit:100})).rows.find(row=>row.id===race).capacity;
    equal(await capacity(),{registered:0,reserved:3});
    const shift=await rpc(cashier.client,'actv_open_shift',{p_opening:0});
    await rpc(cashier.client,'actv_prepare_cash_tender',{p_order_id:order.order_id,p_shift_id:shift.id,p_received:150000});
    const issued=await rpc(cashier.client,'actv_confirm_cash',{p_order_id:order.order_id,p_shift_id:shift.id,p_received:150000});
    equal(await capacity(),{registered:3,reserved:0});
    const before=await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_limit:1});
    const next=await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_limit:1,p_offset:1});
    equal(before.total,3);equal(before.stats.eligible,3);equal(before.rows.length,1);equal(next.rows.length,1);assert(before.rows[0].id!==next.rows[0].id);assertions++;
    const localPhone=await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_query:'(868) 555-0100'});
    equal(localPhone.total,3);equal(localPhone.rows.map(row=>row.atleta_id).sort(),[...athletes].sort());
    equal((await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_query:'8685550100',p_limit:1,p_offset:1})).total,3);
    equal((await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_query:'+52 868 5550100'})).rows.map(row=>row.atleta_id),[athletes[1]]);
    equal((await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_query:'8685550101'})).total,0);
    const directory=await rpc(cashier.client,'actv_operations_athletes',{p_query:'(868) 555-0100',p_limit:100});
    equal(directory.rows.filter(row=>athletes.includes(row.id)).map(row=>row.id).sort(),[...athletes].sort());
    await deny(other.client,'actv_operations_roster',{p_event_id:race,p_query:'8685550100'});
    await deny(organizer.client,'actv_operations_athletes',{p_query:'8685550100'});
    // Complete staff directory sorting uses the same staff authority and phone semantics as Caja.
    const clubName=`Directory club ${randomUUID()}`;
    await db.query("update public.atletas set club=$2,created_at='2026-11-03T00:00:00Z' where id=$1",[athletes[0],clubName]);
    await db.query("update public.atletas set club=$2,created_at='2026-11-02T00:00:00Z' where id=$1",[athletes[1],clubName]);
    await db.query("update public.atletas set club=$2 where id=$1",[athletes[2],clubName+' extra']);
    const directoryFilters={p_query:'(868) 555-0100',p_club:clubName};
    const firstDirectoryPage=await rpc(cashier.client,'actv_operations_athletes_page',{...directoryFilters,p_sort:'nombre_asc',p_limit:1});
    equal(firstDirectoryPage.total,2);equal(firstDirectoryPage.rows.map(row=>row.id),[athletes[0]]);
    const secondDirectoryPage=await rpc(cashier.client,'actv_operations_athletes_page',{...directoryFilters,p_sort:'nombre_asc',p_limit:1,p_offset:1});
    equal(secondDirectoryPage.total,2);equal(secondDirectoryPage.rows.map(row=>row.id),[athletes[1]]);
    equal((await rpc(cashier.client,'actv_operations_athletes_page',{...directoryFilters,p_sort:'nombre_desc'})).rows.map(row=>row.id),[athletes[1],athletes[0]]);
    equal((await rpc(cashier.client,'actv_operations_athletes_page',{...directoryFilters,p_sort:'recientes'})).rows.map(row=>row.id),[athletes[0],athletes[1]]);
    equal((await rpc(cashier.client,'actv_operations_athletes_page',{...directoryFilters,p_offset:2})).rows,[]);
    equal((await rpc(cashier.client,'actv_operations_athletes_page',{...directoryFilters,p_query:'+52 868 5550100'})).rows.map(row=>row.id),[athletes[1]]);
    equal((await rpc(cashier.client,'actv_operations_athletes_page',{p_query:'Ops participant',p_club:clubName+' extra'})).rows.map(row=>row.id),[athletes[2]]);
    await deny(other.client,'actv_operations_athletes_page',directoryFilters);
    const initialScope=(await rpc(other.client,'actv_operations_context')).access_revision;
    await db.query('insert into actv_payments.staff_events(user_id,event_id) values($1,$2)',[other.id,retained.otherRace]);
    equal(initialScope===(await rpc(other.client,'actv_operations_context')).access_revision,false);
    equal((await rpc(other.client,'actv_operations_athletes_page',directoryFilters)).total,0);
    equal((await rpc(other.client,'actv_operations_athletes',{p_query:'Ops participant'})).rows.filter(x=>athletes.includes(x.id)),[]);
    const restricted=await other.client.from('atletas').select('id').in('id',athletes);
    equal(restricted.error,null);
    equal(restricted.data,[]);
    equal((await other.client.from('atletas').update({talla_playera:'XL'}).in('id',athletes).select('id')).data,[]);
    equal(directory.rows.some(row=>'telefono_emergencia' in row || 'fecha_nacimiento' in row || 'email' in row),false);
    const tied=[randomUUID(),randomUUID()].sort();
    for(let n=0;n<tied.length;n++) await db.query("insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,club,talla_playera,created_at) values($1,'Directory tied','Synthetic',$2,'8685550101',$3,'M','2026-11-01T00:00:00Z')",[tied[n],`868555020${n}`,clubName]);
    const tieFilters={p_query:'Directory tied Synthetic',p_club:clubName,p_limit:1};
    for(const p_sort of ['nombre_asc','nombre_desc','recientes']) {
      equal((await rpc(cashier.client,'actv_operations_athletes_page',{...tieFilters,p_sort})).rows.map(row=>row.id),[tied[0]]);
      equal((await rpc(cashier.client,'actv_operations_athletes_page',{...tieFilters,p_sort,p_offset:1})).rows.map(row=>row.id),[tied[1]]);
    }
    await deny(factory(),'actv_operations_athletes_page');
    await deny(organizer.client,'actv_operations_athletes_page',directoryFilters);
    await deny(cashier.client,'actv_operations_athletes_page',{p_sort:'arbitrary column'},'22023');
    await deny(cashier.client,'actv_operations_athletes_page',{p_offset:-1},'22023');
    await deny(cashier.client,'actv_operations_athletes_page',{p_limit:101},'22023');
    await deny(cashier.client,'actv_operations_athletes_page',{p_query:null},'22023');
    await deny(cashier.client,'actv_operations_athletes_page',{p_club:'a'.repeat(257)},'22023');
    // A member of the owning organization retains the existing name/folio
    // lookup, but ownership does not authorize phone searches or staff sales.
    const owner=(await db.query('select organizer_id from actv_payments.events where event_id=$1',[race])).rows[0].organizer_id;
    await db.query('insert into actv_payments.members(organizer_id,user_id) values($1,$2)',[owner,organizer.id]);
    const organizerRoster=await rpc(organizer.client,'actv_operations_roster',{p_event_id:race,p_query:'Ops participant 0'});
    equal(organizerRoster.total,1);equal(organizerRoster.can_sell,false);
    equal(Object.keys(organizerRoster.stats).sort(),['attended','registrations']);
    equal(Object.keys(organizerRoster.rows[0]).sort(),['atletas','attended','can_mark_attendance','folio_asignado','id','paquete_comprado']);
    equal(Object.keys(organizerRoster.rows[0].atletas).sort(),['apellido','nombre','talla_playera']);
    equal(organizerRoster.rows[0].atletas.nombre,'Ops participant 0');
    await deny(organizer.client,'actv_operations_roster',{p_event_id:race,p_filter:'delivered'},'22023');
    await deny(organizer.client,'actv_operations_roster',{p_event_id:race,p_sort:'fecha_desc'},'22023');
    const organizerAttendance=await rpc(organizer.client,'actv_organizer_attendance',{p_event_id:race});
    equal(Object.keys(organizerAttendance.registrations[0]).sort(),['attended','can_mark_attendance','folio','name','package','registration_id','shirt_size']);
    const organizerHistory=await rpc(organizer.client,'actv_attendance_history',{p_registration_id:organizerRoster.rows[0].id});
    equal(Object.keys(organizerHistory).sort(),['can_correct','present','registration_id']);
    equal((await rpc(organizer.client,'actv_operations_roster',{p_event_id:race,p_query:'(868) 555-0100'})).total,0);
    await db.query('delete from actv_payments.members where organizer_id=$1 and user_id=$2',[owner,organizer.id]);
    await db.query("update public.atletas set nombre='Mutable replacement' where id=$1",[athletes[0]]);
    equal((await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_query:'Ops participant 0'})).total,1);
    equal((await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_query:'Mutable replacement'})).total,0);
    equal((await rpc(cashier.client,'actv_operations_athletes',{p_query:'Mutable replacement',p_limit:1})).rows[0].id,athletes[0]);
    equal(await rpc(cashier.client,'actv_operations_athlete_duplicate',{p_name:'Mutable replacement',p_surname:'Snapshot roster',p_phone_last4:'0100'}),true);
    await deny(organizer.client,'actv_operations_athlete_duplicate',{p_name:'Mutable replacement',p_surname:'Snapshot roster',p_phone_last4:'0100'});
    const history=await rpc(cashier.client,'actv_operations_history',{p_athlete_id:athletes[0],p_limit:1});equal(history.total,1);equal(history.rows[0].atletas.nombre,'Ops participant 0');
    await deny(organizer.client,'actv_operations_history',{p_athlete_id:athletes[0]});
    await rpc(cashier.client,'actv_record_attendance',{p_event_id:race,p_registration_id:issued.registrations[0].id});
    equal((await rpc(cashier.client,'actv_operations_roster',{p_event_id:race,p_filter:'present'})).total,1);
    await deny(manager.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(manager.client,'actv_operations_event',{p_event_id:race})).edit_revision,
      p_event_id:race,p_values:{...values,name:'Changed sold edition'}},'23514');
    await deny(manager.client,'actv_configure_event',{p_event_id:race,p_online_enabled:false,p_slug:'changed-'+randomUUID()},'23514');
    await deny(manager.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(manager.client,'actv_operations_event',{p_event_id:race})).edit_revision,
      p_event_id:race,p_values:{...values,capacity:2}},'23514');
    const stale=await manager.client.from('eventos').update({activo:false}).eq('id',race);assert(stale.error,'Retired direct event update must fail');assertions++;
    const ownRace=randomUUID();await rpc(organizer.client,'actv_operations_save_event',{p_event_id:ownRace,p_values:{...values,organizer_id:profile.organizer_id,name:'Organizer owned operations',slug:'own-'+randomUUID()}});
    equal((await db.query('select organizer_id from actv_payments.events where event_id=$1',[ownRace])).rows[0].organizer_id,profile.organizer_id);
    const ownedEvent=await rpc(organizer.client,'actv_operations_event',{p_event_id:ownRace});equal(ownedEvent.can_sell,false);equal(ownedEvent.can_manage,true);
    await deny(organizer.client,'actv_configure_event',{p_event_id:ownRace,p_online_enabled:false,p_reader_id:'tmr_unauthorized'},'42501');
    await deny(organizer.client,'actv_configure_event',{p_event_id:ownRace,p_online_enabled:true},'23514');
    await db.query('insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values($1,false,$2,true)',[profile.organizer_id,'acct_ops'+randomUUID().replaceAll('-','')]);
    const ownValues={...values,organizer_id:profile.organizer_id,organizer_id:profile.organizer_id,name:'Organizer owned operations',slug:ownedEvent.slug,price2:5,package_name2:'Small cash only'};
    await deny(organizer.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(organizer.client,'actv_operations_event',{p_event_id:ownRace})).edit_revision,
      p_event_id:ownRace,p_values:{...ownValues,online_enabled:true}},'23514');
    await rpc(organizer.client,'actv_operations_save_event_guarded',{
      p_expected_revision:(await rpc(organizer.client,'actv_operations_event',{p_event_id:ownRace})).edit_revision,
      p_event_id:ownRace,p_values:ownValues});
    await deny(organizer.client,'actv_configure_event',{p_event_id:ownRace,p_online_enabled:true},'23514');
    await deny(organizer.client,'actv_operations_save_event',{p_event_id:race,p_values:values});
    equal((await rpc(organizer.client,'actv_operations_events')).rows.map(r=>r.id),[ownRace]);
    await db.query('delete from actv_payments.members where user_id=$1',[organizer.id]);
    await deny(organizer.client,'actv_operations_event',{p_event_id:ownRace});
    await db.query('update actv_payments.staff set active=false where user_id=$1',[cashier.id]);
    await deny(cashier.client,'actv_operations_event',{p_event_id:race});
    await deny(cashier.client,'actv_operations_roster',{p_event_id:race});
    await deny(cashier.client,'actv_operations_athletes');
    await deny(cashier.client,'actv_operations_athletes_page');
    equal((await rpc(cashier.client,'actv_operations_events')).rows,[]);
    equal((await db.query('select count(*)::int as n from public.inscripciones where evento_id=$1',[race])).rows[0].n,3);
    return{assertions,actualAuthAndPostgrest:true,boundedEventScopedReads:true,snapshotRoster:true,legacyContinuity:true,explicitEnvironment:true,modeChangeClearsReader:true,activeRevocation:true,oldEventWritersDenied:true,productionQualified:false};
  } finally {if(owned.length)await db.query('delete from actv_payments.staff where user_id=any($1::uuid[])',[owned]);}
}
