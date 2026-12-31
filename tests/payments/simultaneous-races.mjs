import { raceWrite } from '../../supabase/functions/_shared/registration/race-writes.ts';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

// Only called by staging-payments after it verifies the loopback disposable DB.
// Same routing as the organizer portal. Each race has its own provider.
// Payment confirmation is simulated. No outbound requests or live credentials.
export async function simultaneousRaces({ db, event, buyer, id, rpc, percentile, large, scan, poolMode }) {
  const total = large ? 10000 : 150;
  const concurrency = large ? 500 : 30;
  const sellers = [];
  const races = [];
  for (let i = 0; i < 10; i++) {
    const seller = randomUUID();
    const stripe = i % 2 === 0;
    const account = 'acct_matrix' + i;
    const collector = String(7834000 + i);
    const provider = stripe ? 'stripe' : 'mercadopago';
    await db.query('insert into actv_payments.organizers(id,name) values($1,$2)', [seller, 'Synthetic seller ' + i]);
    if (stripe) {
      await db.query('insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values($1,false,$2,true)',[seller,account]);
    } else {
      await db.query('insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready) values($1,false,$2,true)',[seller,collector]);
    }
    sellers.push({ seller, stripe, account, collector, provider });
  }
  for (let i = 0; i < 30; i++) {
    const seller = sellers[i % 10];
    const capacity = Math.floor(total / 30) + Number(i < total % 30);
    const race = await event(capacity, seller.seller);
    await db.query('update actv_payments.events set online_enabled=$2,mercadopago_enabled=not $2,sandbox_fee_per_folio=1500 where event_id=$1',[race,seller.stripe]);
    races.push({ ...seller, race, capacity });
  }
  for (const row of sellers) {
    await db.query('update actv_payments.events set online_provider=$1 where organizer_id=$2',[row.provider,row.seller]);
  }
  const operators = Array.from({length:50},()=>randomUUID());
  for (const [n,user] of operators.entries()) {
    await db.query("insert into public.perfiles(id,email,rol,eventos_asignados) values($1,$2,'Cajero','{}')",[user,user+'@example.invalid']);
    await db.query("insert into actv_payments.staff(user_id,role,all_events) values($1,'cashier',false)",[user]);
    await db.query('insert into actv_payments.staff_events(user_id,event_id) values($1,$2)',[user,races[n%30].race]);
  }

  const times = [], scans = [], waits = [], afterCheckout = [];
  const start = performance.now();
  for (let step = 0; step < total; step += concurrency) {
    await Promise.all(Array.from({length:concurrency},async (_,i)=>{
      const n = step + i;
      const {race, stripe, account, collector, provider} = races[n%30];
      const args=[race,randomUUID(),JSON.stringify([buyer]),'matrix-'+n+'@example.invalid'];
      const suffix='matrix'+n;
      const begin = performance.now();
      let issued;
      if (stripe) {
        const o=await raceWrite(race,'reserve',()=>rpc('actv_reserve_stripe_elements',[...args,false]));
        assert.equal(o.account_id,account);
        await rpc('actv_attach_stripe_elements',[o.order_id,account,false,id('pi',suffix)]);
        const pay=()=>raceWrite(race,'confirm',()=>rpc('actv_confirm_stripe',[o.order_id,account,false,id('pi',suffix),50000,'mxn',null,id('ch',suffix)]));
        issued=await pay();
        if(n%5===0) assert.deepEqual(await pay(),issued);
      } else {
        const o=await raceWrite(race,'reserve',()=>rpc('actv_reserve_mp_direct',[...args,collector,false]));
        assert.equal(o.mercadopago_collector_id,collector);
        const a=await rpc('actv_acquire_mp_dispatch',[o.order_id,false]);
        assert.equal(a.send,true);
        const pay=()=>raceWrite(race,'confirm',()=>rpc('actv_apply_mp_direct',[a.id,String(899000000+n),'captured',0,1500,0]));
        issued=await pay();
        if(n%5===0) assert.deepEqual(await pay(),issued);
      }
      times.push(performance.now()-begin);
      assert.equal(issued.event_id,race);
      assert.equal(issued.provider,provider);
      assert.equal(issued.state,'issued');
      assert.equal(issued.registrations.length,1);
      if(n%150<50) {
        const user=operators[n%150];
        const reg=issued.registrations[0];
        const scanArgs=[race,'ACTV1|'+race+'|'+reg.id,'all'];
        const at=performance.now();
        const wait=[];
        const roster=await scan(scanArgs,user,wait);
        const duration=performance.now()-at;
        scans.push(duration);
        waits.push(wait[0]);
        afterCheckout.push(duration-wait[0]);
        assert.equal(roster.rows[0].id,reg.id);
        if(n<50) await assert.rejects(scan(scanArgs,operators[(n+1)%50]),{code:'42501'});
      }
    }));
  }
  const rows=(await db.query(`select o.event_id, count(*)::int n, count(distinct r.folio_asignado)::int folios,
    count(distinct o.id)::int orders, count(distinct c.order_id)::int captures,
    count(*) filter(where c.amount is distinct from o.amount or c.currency is distinct from o.currency or
      o.application_fee_amount<>1500 or o.live_mode or o.organizer_id<>e.organizer_id or r.evento_id<>o.event_id
      or not r.actv_eligible or o.state<>'issued')::int failures
    from actv_payments.orders o join actv_payments.events e on e.event_id=o.event_id
    left join actv_payments.captures c on c.order_id=o.id
    left join actv_payments.items i on i.order_id=o.id left join public.inscripciones r on r.actv_order_item_id=i.id
    where o.event_id=any($1::uuid[]) group by 1`,[races.map(r=>r.race)])).rows;
  for(const {race,capacity} of races) assert.deepEqual(rows.find(r=>r.event_id===race),
    {event_id:race,n:capacity,folios:capacity,orders:capacity,captures:capacity,failures:0});
  console.log('[race-matrix]',JSON.stringify({orders:total,concurrency,poolMode,organizers:10,races:30,
    cashiers:operators.length,duplicateConfirmations:total/5,deniedCrossRace:50,scans:scans.length,
    p95WaitMs:percentile(waits,.95),p95AfterConnectMs:percentile(afterCheckout,.95),
    p95WorkflowMs:percentile(times,.95),p95ScanMs:percentile(scans,.95),seconds:Math.round((performance.now()-start)/10)/100}));
}
