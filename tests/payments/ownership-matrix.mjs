import { raceWrite } from '../../supabase/functions/_shared/registration/race-writes.ts';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';

// Called only from the disposable, loopback-only payment suite. No provider traffic.
export async function ownershipMatrix({ db, event, buyer, rpc, cashier, large=false }) {
  const total=large?10000:4;
  const capacity=large?total/4:4;
  const choose = 'actv_set_organizer_payment_provider_guarded';
  const status = 'actv_organizer_payment_status';
  const assign = 'actv_assign_payment_owner';
  const email = id => id + '@example.invalid';
  const refuse = (promise, code='42501') => assert.rejects(promise,{code});
  const identity = async () => {
    const user=randomUUID();
    await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[user,email(user)]);
    await db.query("insert into public.perfiles(id,email,rol) values($1,$2,'Sin acceso') on conflict(id) do nothing",[user,email(user)]);
    return user;
  };
  const orgs = await Promise.all([0,1].map(async n => ({
    org:randomUUID(), owner:await identity(), admin:await identity(),
    account:'acct_OwnerMatrix'+n, collector:String(8876700+n),
  })));
  const member = (org,user) => db.query(
    'insert into actv_payments.members(organizer_id,user_id,payment_admin) values($1,$2,true)',[org,user]);
  for (const row of orgs) {
    const {org,owner,admin}=row;
    await db.query('insert into actv_payments.organizers(id,name) values($1,$2)',[org,'Synthetic '+org]);
    await member(org,owner);
    await member(org,admin);
    const args=[org,owner,email(owner),'Verified synthetic file'];
    await refuse(rpc(assign,args,owner));
    await refuse(rpc(assign,[org,owner,email(admin),args[3]],cashier));
    await Promise.all([rpc(assign,args,cashier),rpc(assign,args,cashier)]);
    await refuse(rpc(assign,[org,admin,email(admin),args[3]],cashier),'PT409');
    const races=await Promise.all([event(capacity,org),event(capacity,org)]);
    [row.stripe,row.mp]=races;
    await db.query('update actv_payments.events set online_enabled=false,sandbox_fee_per_folio=1500 where event_id=any($1)',[races]);
  }
  // User A owns A, and is also a publishing administrator in B.
  await member(orgs[1].org,orgs[0].owner);
  const races=orgs.flatMap(o=>['stripe','mercadopago'].map(provider=>({
    ...o,provider,race:provider==='stripe'?o.stripe:o.mp,
    other:provider==='stripe'?'mercadopago':'stripe',
  })));
  await Promise.all(races.map(async ({org,race,provider,owner,admin})=>{
    const outsider=orgs.find(o=>o.org!==org).owner;
    for (const actor of [admin,cashier,outsider]) {
      await refuse(rpc(choose,[race,provider,null,[]],actor));
      await refuse(rpc('actv_organizer',[actor,race]));
      await refuse(rpc('actv_mp_organizer_status',[race],actor));
      await refuse(rpc('actv_set_account',[actor,race,'acct_denied',false,true]));
      if (actor!==outsider || actor===orgs[0].owner) {
        assert.equal((await rpc(status,[race],actor)).is_payment_owner,false);
        assert.equal((await rpc('actv_organizer_event_detail',[race],actor)).account_id,null);
      } else await refuse(rpc(status,[race],actor));
    }
    const competing=await Promise.allSettled(['stripe','mercadopago'].map(candidate=>
      rpc(choose,[race,candidate,null,[]],owner)));
    assert.equal(competing.filter(r=>r.status==='fulfilled').length,1);
    assert.equal(competing.find(r=>r.status==='rejected').reason.code,'PT409');
    const winner=competing.find(r=>r.status==='fulfilled').value.provider;
    if (winner!==provider) await rpc(choose,[race,provider,winner,[]],owner);
    await refuse(rpc(choose,[race,provider,null,[]],owner),'PT409');
    assert.equal((await rpc(status,[race],owner)).provider,provider);
  }));
  const cipher='synthetic-encrypted-material-'.repeat(3);
  const link=async ({mp,owner,org,collector})=>{
    const state=randomBytes(32).toString('hex'), browser=randomBytes(32).toString('hex');
    await rpc('actv_mp_oauth_begin',[owner,mp,false,state,browser,cipher]);
    const consumed=await rpc('actv_mp_oauth_consume',[state,browser,false]);
    assert.equal(consumed.organizer_id,org);
    return [owner,mp,org,consumed.generation,false,collector,'TEST-public-key',cipher,cipher,new Date(Date.now()+3600000).toISOString()];
  };
  await Promise.all(orgs.map(async row=>{
    const {org,account,owner,admin,stripe,mp}=row;
    await refuse(rpc('actv_set_account',[owner,mp,account,false,true]));
    await refuse(rpc('actv_mp_oauth_begin',[admin,mp,false,'a'.repeat(64),'b'.repeat(64),cipher]));
    await rpc('actv_set_account',[owner,stripe,account,false,true]);
    await assert.rejects(rpc('actv_set_account',[owner,stripe,'acct_OtherDestination',false,true]));
    await refuse(rpc('actv_set_account',[owner,stripe,account,true,true]),'23514');
    assert.equal((await rpc('actv_organizer_event_detail',[stripe],admin)).account_id,null);
    const stale=await link(row);
    await rpc(choose,[mp,'stripe','mercadopago',[]],owner);
    await rpc(choose,[mp,'mercadopago','stripe',[]],owner);
    await refuse(rpc('actv_mp_oauth_save',stale));
    const fresh=await link(row);
    await refuse(rpc('actv_mp_oauth_save',[owner,stripe,org,...fresh.slice(3)]));
    await refuse(rpc('actv_mp_oauth_save',[owner,mp,org,fresh[3],true,...fresh.slice(5)]));
    await rpc('actv_mp_oauth_save',fresh);
    await refuse(rpc('actv_mp_oauth_save',fresh));
    await rpc('actv_configure_event',[stripe,true],owner);
    await rpc('actv_mp_configure_event',[mp,true],owner);
    assert.equal((await rpc(status,[mp],owner)).ready,true);
  }));
  const catalog = async race => (await rpc('actv_catalog',[race,null]))?.payment_providers ?? [];
  const first=orgs[0];
  await db.query('update actv_payments.accounts set ready=false where organizer_id=$1',[first.org]);
  assert.deepEqual(await catalog(first.stripe),[]);
  assert.deepEqual(await catalog(first.mp),['mercadopago']);
  assert.deepEqual(await catalog(orgs[1].stripe),['stripe']);
  await db.query('update actv_payments.accounts set ready=true where organizer_id=$1',[first.org]);
  await db.query('update actv_payments.mercadopago_credentials set needs_reauthorization=true where organizer_id=$1',[first.org]);
  assert.deepEqual(await catalog(first.mp),[]);
  assert.deepEqual(await catalog(first.stripe),['stripe']);
  assert.deepEqual(await catalog(orgs[1].mp),['mercadopago']);
  await assert.rejects(rpc('actv_reserve_mp_direct',[first.mp,randomUUID(),JSON.stringify([buyer]),email(randomUUID()),first.collector,false]));
  await db.query('update actv_payments.mercadopago_credentials set needs_reauthorization=false where organizer_id=$1',[first.org]);
  const times=[],admission=[],poolWait=[],beforeSql=[];
  const p95=values=>Number(values.sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1]?.toFixed(2));
  function write(race,phase,name,args) {
    const start=performance.now();
    return raceWrite(race,phase,async ()=>{
      const waiting=performance.now()-start;
      const pool=[];
      try {
        return await rpc(name,args,'service_role',undefined,pool);
      } finally {
        if (pool.length) {
          admission.push(waiting);
          poolWait.push(pool[0]);
          beforeSql.push(waiting+pool[0]);
        }
      }
    });
  }
  let replayed=0;
  async function buy(i) {
    const {race,provider,owner,other,collector,account}=races[i%4];
    const probe=i<4;
    const start=performance.now();
    if (probe) {
      assert.deepEqual(await catalog(race),[provider]);
    }
    const args=[race,randomUUID(),JSON.stringify([buyer]),email(randomUUID())];
    const stripe=provider==='stripe';
    const reserve=()=>write(race,'reserve','actv_reserve_stripe_elements',[...args,false]);
    const mp=()=>write(race,'reserve','actv_reserve_mp_direct',[...args,collector,false]);
    if (probe) await assert.rejects(stripe?mp():reserve());
    const order=await (stripe?reserve():mp());
    assert.equal(stripe?order.account_id:order.mercadopago_collector_id,stripe?account:collector);
    if (probe) await refuse(rpc(choose,[race,other,provider,[race]],owner),'PT409');
    let confirm;
    if (stripe) {
      const pi='pi_ownership'+i;
      await rpc('actv_attach_stripe_elements',[order.order_id,account,false,pi]);
      confirm=()=>write(race,'confirm','actv_confirm_stripe',[order.order_id,account,false,pi,50000,'mxn',null,'ch_ownership'+i]);
    } else {
      const dispatch=await rpc('actv_acquire_mp_dispatch',[order.order_id,false]);
      assert.equal(dispatch.send,true);
      confirm=()=>write(race,'confirm','actv_apply_mp_direct',[dispatch.id,String(889000000+i),'captured',0,1500,0]);
    }
    const issued=await confirm();
    times.push(performance.now()-start);
    if (probe || i%5===0) {
      assert.deepEqual(await confirm(),issued);
      replayed++;
    }
    assert.equal(issued.state,'issued');
    assert.equal(issued.event_id,race);
    assert.equal(issued.provider,provider);
    assert.equal(issued.registrations.length,1);
    if (!probe) return;
    assert.equal((await rpc(status,[race],owner)).provider_locked,true);
    await refuse(rpc(choose,[race,other,provider,[race]],owner),'PT409');
    assert.deepEqual(await catalog(race),[provider]);
  }
  await Promise.all(races.map((_,i)=>buy(i)));
  for (let i=4;i<total;i+=500) {
    await Promise.all(Array.from({length:Math.min(500,total-i)},(_,j)=>buy(i+j)));
  }
  const counts=await db.query(`select o.event_id,count(*)::int n,count(distinct i.folio_asignado)::int folios,
    count(distinct c.order_id)::int captures,count(*) filter(where i.evento_id is distinct from o.event_id or
      o.organizer_id<>e.organizer_id or o.payment_provider<>e.online_provider or o.live_mode
      or c.amount<>o.amount or o.state<>'issued')::int invalid
    from actv_payments.orders o join actv_payments.events e on e.event_id=o.event_id
    left join actv_payments.captures c on c.order_id=o.id
    left join actv_payments.items x on x.order_id=o.id
    left join public.inscripciones i on i.actv_order_item_id=x.id
    where o.event_id=any($1) group by o.event_id`,[races.map(r=>r.race)]);
  for(const {race} of races) assert.deepEqual(counts.rows.find(r=>r.event_id===race),
    {event_id:race,n:total/4,folios:total/4,captures:total/4,invalid:0});
  const pending=await link(first);
  await db.query('update actv_payments.members set payment_admin=false where organizer_id=$1 and user_id=$2',[first.org,first.owner]);
  await db.query('update actv_payments.members set payment_admin=true where organizer_id=$1 and user_id=$2',[first.org,first.owner]);
  await refuse(rpc('actv_mp_oauth_save',pending));
  assert.equal((await rpc(status,[first.stripe],first.owner)).is_payment_owner,false);
  const history=await db.query('select action from actv_payments.payment_owner_history where organizer_id=$1 order by id',[first.org]);
  assert.deepEqual(history.rows.map(r=>r.action),['INSERT','DELETE']);
  times.sort((a,b)=>a-b);
  await rpc(assign,[first.org,first.owner,email(first.owner),'Synthetic reverification'],cashier);
  await refuse(rpc('actv_mp_oauth_save',pending));
  console.log('[ownership]',JSON.stringify({organizers:2,races:4,sellerAccounts:4,folios:total,
    replayed,parallel:Math.min(total,500),p95Ms:Number(times[Math.ceil(times.length*.95)-1].toFixed(2)),
    writeAdmissionP95Ms:p95(admission),writePoolP95Ms:p95(poolWait),writeTotalWaitP95Ms:p95(beforeSql),
    invalid:0,revocation:true,outageIsolation:true}));
}
