import { reconcileMercadoPagoSettlement } from '../../supabase/functions/_shared/payments/mercado-pago/mercado-pago-settlements.ts';
import assert from 'node:assert/strict';
import type pg from 'npm:pg@8.23.1';
import { encryptOAuthSecret } from '../../supabase/functions/_shared/payments/mercado-pago/mercado-pago-oauth-crypto.ts';

// Same local RPC transport as staging-edge. No request can reach a real gateway.
export async function verifySellerRouting(
  db: pg.Pool,
  checkout: (data: object) => Promise<{ orderId: string; orderToken: string; status: string; folios: string[] }>,
  sendEvent: (event: object) => Promise<unknown>,
) {
  const local = globalThis.fetch;
  const races: Array<{
    eventId: string; org: string; account: string; seller: string; collector: string; stripe: boolean; paymentId: string;
  }> = [];
  for (let n = 0; n < 2; n++) {
    const org = crypto.randomUUID();
    const account = 'acct_EdgeMatrix' + n;
    const seller = 'APP_USR-synthetic-matrix-' + n;
    const collector = String(7586400 + n);
    const encrypt = (value: string) => encryptOAuthSecret(value, new Uint8Array(32), org, false);
    await db.query("insert into actv_payments.organizers(id,name) values($1,'Synthetic Edge matrix')", [org]);
    const owner = crypto.randomUUID();
    const email = owner+'@example.invalid';
    const client = await db.connect();
    try {
      await client.query('begin');
      await client.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[owner,email]);
      await client.query("insert into public.perfiles(id,email,rol) values($1,$2,'Sin acceso') on conflict(id) do nothing",[owner,email]);
      await client.query('insert into actv_payments.members(organizer_id,user_id,payment_admin) values($1,$2,true)',[org,owner]);
      await client.query("select set_config('request.jwt.claim.sub',(select user_id::text from actv_payments.staff where role='manager' and all_events limit 1),true)");
      await client.query('set local role authenticated');
      await client.query("select public.actv_assign_payment_owner($1,$2,$3,'Verified synthetic seller')",[org,owner,email]);
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
    await db.query('insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values($1,false,$2,true)',[org,account]);
    await db.query('insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready) values($1,false,$2,true)',[org,collector]);
    await db.query(`insert into actv_payments.mercadopago_credentials
      (organizer_id,live_mode,collector_id,public_key,access_ciphertext,refresh_ciphertext,expires_at)
      values($1,false,$2,'APP_USR-fixture-public-key-'||$2,$3,$4,now()+interval '1 hour')`,
      [org,collector,await encrypt(seller),await encrypt('fixture-refresh-'+n)]);
    for (const stripe of [true,false]) {
      const eventId = crypto.randomUUID();
      await db.query(`insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,nombre_precio_1,precio_1,
        folio_inicial,cupo_maximo) values($1,'Edge payment routing',current_date+7,'ACTV','5k','Individual',350,1,1)`,[eventId]);
      await db.query(`insert into actv_payments.events(event_id,organizer_id,online_provider,
        online_enabled,mercadopago_enabled,sandbox_fee_per_folio) values($1,$2,$3,$4,not $4,1500)`,
        [eventId,org,stripe?'stripe':'mercadopago',stripe]);
      races.push({ eventId,org,account,seller,collector,stripe,paymentId:String(89763000+n) });
    }
  }
  const orders = new Map<string, typeof races[number]>();
  const intents = new Map<string, Record<string, unknown>>();
  const attempts = new Map<string, string>();
  let mpPosts=0;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input,init);
    const url = new URL(request.url);
    if (url.hostname==='staging-fixture.invalid') return await local(request);
    if (url.hostname==='api.stripe.com') {
      const creating = request.method==='POST';
      const form = new URLSearchParams(creating ? await request.text() : '');
      const id = creating ? 'pi_' + form.get('metadata[actv_order_id]')!.replaceAll('-','') : url.pathname.split('/').at(-1)!;
      const order = [...orders.keys()].find(key => id==='pi_'+key.replaceAll('-',''))!;
      const race = orders.get(order);
      assert(race?.stripe);
      assert.equal(request.headers.get('stripe-account'),race.account);
      if (creating) {
        assert.equal(url.pathname,'/v1/payment_intents');
        assert.equal(form.get('amount'),'35000');
        assert.equal(form.get('application_fee_amount'),'1500');
        assert.equal(intents.has(id),false);
        intents.set(id,{ id, amount:35000,amount_received:0,currency:'mxn',application_fee_amount:1500,
          client_secret:id+'_secret_fixture',livemode:false,status:'requires_payment_method',
          metadata:{actv_order_id:order,actv_channel:'online',actv_flow:'elements'} });
      }
      return Response.json(intents.get(id));
    }
    assert.equal(url.hostname,'api.mercadopago.com');
    const race = races.find(r => !r.stripe && request.headers.get('authorization')==='Bearer '+r.seller);
    assert(race);
    if (url.pathname==='/users/me') return Response.json({id:race.collector,country_id:'MX',tags:['test_user']});
    if (request.method==='POST') {
      assert.equal(url.pathname,'/v1/payments');
      const body = await request.json();
      assert.equal(body.transaction_amount,350);
      assert.equal(body.application_fee,15);
      const order = (await db.query('select order_id from actv_payments.mercadopago_attempts where id=$1',
        [body.external_reference])).rows[0].order_id;
      assert.equal(orders.get(order)?.eventId,race.eventId);
      assert.equal(request.headers.get('x-idempotency-key'),body.external_reference);
      attempts.set(race.paymentId,body.external_reference);
      mpPosts++;
    } else assert.equal(url.pathname,'/v1/payments/'+race.paymentId);
    return Response.json({ id:race.paymentId,collector_id:race.collector,external_reference:attempts.get(race.paymentId),
      currency_id:'MXN',live_mode:false,transaction_amount:350,transaction_amount_refunded:0,
      payment_type_id:'credit_card',installments:1,captured:true,status:'approved',status_detail:'accredited',
      money_release_status:'released',money_release_date:'2024-03-04T00:00:00Z',
      transaction_details:{net_received_amount:race.collector.endsWith('0') ? 325 : 325.01},
      fee_details:[{type:'application_fee',amount:15},{type:'mercadopago_fee',amount:10,fee_payer:'collector'}] });
  };
  try {
    const reserved = await Promise.all(races.map(async race => {
      const request = {eventId:race.eventId,idempotencyKey:crypto.randomUUID()};
      const suffix = race.stripe ? 'elements' : 'mp';
      const result = await checkout({action:'reserve_'+suffix,...request,buyerEmail:'buyer@example.invalid',
        participants:[{nombre:'Runner',apellido:'Fixture',telefono:'8685550100',telefono_emergencia:'8685550101',talla_playera:'M',package:1}]});
      assert.equal((await checkout({action:'recover_'+suffix,...request})).orderId,result.orderId);
      orders.set(result.orderId,race);
      return {orderId:result.orderId,orderToken:result.orderToken};
    }));
    assert.equal(orders.size,4);
    // A capability from the other organizer must not authorize a bundled read.
    const inspect = (index: number, token: string, liveMode: boolean) =>
      db.query('select public.actv_guest_checkout_status($1,$2,$3)', [reserved[index].orderId,token,liveMode]);
    await assert.rejects(inspect(0,reserved[2].orderToken,false),{code:'42501'});
    await assert.rejects(inspect(0,reserved[0].orderToken,true),{code:'P0002'});
    for (const signature of ['actv_guest_checkout_status(uuid,uuid,boolean)',
      'actv_claim_mp_settlement(boolean)','actv_finish_mp_settlement(boolean,uuid,uuid,jsonb)',
      'actv_apply_mp_direct_mode(boolean,uuid,text,text,bigint,bigint,bigint)',
      'actv_receive_stripe_event(text,boolean,text,text,text,uuid)']) {
      const rights = await db.query(`select has_function_privilege('anon',$1,'execute') as anon,
        has_function_privilege('authenticated',$1,'execute') as member,
        has_function_privilege('service_role',$1,'execute') as service`,['public.'+signature]);
      assert.deepEqual(rights.rows,[{anon:false,member:false,service:true}]);
    }
    await Promise.all(reserved.map(async (credentials,index) => {
      const race = races[index];
      const suffix = credentials.orderId.replaceAll('-','');
      if (race.stripe) {
        await checkout({action:'open_elements',...credentials});
        const intent='pi_'+suffix;
        const fixture=intents.get(intent)!;
        Object.assign(fixture,{status:'succeeded',amount_received:35000,latest_charge:{
          id:'ch_'+suffix,captured:true,paid:true,livemode:false,currency:'mxn',amount_captured:35000,
          payment_intent:intent,payment_method_details:{type:'card'},amount_refunded:0,disputed:false,
        }});
        const notice={id:'evt_'+suffix,account:race.account,type:'payment_intent.succeeded',
          livemode:false,data:{object:{id:intent,metadata:fixture.metadata}}};
        await sendEvent(notice);
        await sendEvent(notice);
      } else {
        await checkout({action:'submit_mp',...credentials,cardToken:'fixture-card-token',method:'visa'});
        await checkout({action:'open_mp',...credentials});
        await checkout({action:'open_mp',...credentials});
      }
      const result=await checkout({action:'status',...credentials});
      assert.equal(result.status,'issued');
      assert.equal(result.folios.length,1);
      const binding = await db.query(`select o.event_id,o.organizer_id,o.account_id,o.mercadopago_collector_id
        from actv_payments.orders o join actv_payments.captures c on c.order_id=o.id
        join actv_payments.items x on x.order_id=o.id join public.inscripciones i on i.actv_order_item_id=x.id
        where o.id=$1 and i.evento_id=o.event_id and c.amount=35000`,[credentials.orderId]);
      assert.deepEqual(binding.rows,[{event_id:race.eventId,organizer_id:race.org,
        account_id:race.stripe?race.account:null,mercadopago_collector_id:race.stripe?null:race.collector}]);
    }));
    const ids=reserved.map(c=>c.orderId);
    // Prioritize only this synthetic cohort in the disposable database.
    await db.query("update actv_payments.mp_settlements set check_after='epoch' where order_id=any($1)",[ids]);
    assert.equal((await db.query("select public.actv_claim_mp_settlement(true) as job")).rows[0].job,null);
    const states=await Promise.all([reconcileMercadoPagoSettlement(),reconcileMercadoPagoSettlement()]);
    assert.deepEqual(states.sort(),['released','review']);
    const observed=await db.query(`select s.status,s.net::int,s.platform_fee::int,s.provider_fee::int
      from actv_payments.mp_settlements s join actv_payments.orders o on o.id=s.order_id
      where s.order_id=any($1) and o.state='issued' and s.lease is null order by o.mercadopago_collector_id`,[ids]);
    assert.deepEqual(observed.rows,[
      {status:'released',net:32500,platform_fee:1500,provider_fee:1000},
      {status:'review',net:32501,platform_fee:1500,provider_fee:1000},
    ]);
    assert.equal(intents.size,2);
    assert.equal(mpPosts,2);
    console.log('[edge-sellers] 2 organizers, 4 simultaneous races, 2 Stripe intents, 2 MP submissions, 4 captures and folios');
  } finally {
    globalThis.fetch=local;
  }
}
