import { strict as assert } from 'node:assert';
import { createHmac } from 'node:crypto';
import { webhookHandler } from '../../../actv-mercadopago-webhook/index.ts';
import { exchangeOAuthToken } from './mercado-pago-oauth.ts';
import { oauthRandom } from './mercado-pago-oauth-crypto.ts';
import { releaseObservation } from './mercado-pago-settlements.ts';
import { getMercadoPagoChargeback, submitMercadoPagoSandboxPayment } from './mercado-pago.ts';

Deno.test('provider fees and seller net require independent evidence in cents', () => {
  const payment = { transaction_details:{ net_received_amount:'325.00' }, fee_details:[
    { type:'application_fee',amount:15 },{ type:'mercadopago_fee',fee_payer:'collector',amount:10 },
  ] };
  const row = releaseObservation(payment);
  assert.equal(row.processor,1000);
  assert.equal(row.platform,1500);
  assert.equal(row.net,32500);
  assert.equal(releaseObservation({}).net,null);
  assert.equal(releaseObservation({}).processor,null);
  assert.equal(releaseObservation({ ...payment, application_fee:16 }).platform,null);
  assert.equal(releaseObservation({ ...payment, fee_details:[...payment.fee_details,payment.fee_details[1]] }).processor,null);
});

Deno.test('isolated live servicing contract rejects test sellers, wrong signatures and new charges', async () => {
  const base='https://fixture.invalid';
  const webhook=base+'/functions/v1/actv-mercadopago-webhook';
  const secret=oauthRandom();
  const env = {
    ACTV_STRIPE_MODE:'live', ACTV_APP_URL:base, SUPABASE_URL:base, SUPABASE_SERVICE_ROLE_KEY:'fixture-service-key',
    ACTV_MP_LIVE_SERVICING_ORIGIN:base, ACTV_MP_LIVE_WEBHOOK_SECRET:secret,
    ACTV_MP_LIVE_WEBHOOK_URL:webhook, ACTV_MP_LIVE_OAUTH_CLIENT_ID:'123456',
    ACTV_MP_LIVE_OAUTH_CLIENT_SECRET:'fixture', ACTV_MP_LIVE_OAUTH_ENCRYPTION_KEY:oauthRandom(),
    ACTV_MP_LIVE_OAUTH_REDIRECT_URL:base+'/api/mercadopago/callback',
  };
  const saved=Object.keys(env).map(k=>[k,Deno.env.get(k)] as const);
  const original=globalThis.fetch;
  let queued=0, posts=0, testSeller=false;
  try {
    for(const [k,v] of Object.entries(env)) Deno.env.set(k,v);
    globalThis.fetch=async (input,init) => {
      const req=new Request(input,init);
      if (req.url===base+'/rest/v1/rpc/actv_queue_bound_mp_direct_notice') {
        assert.deepEqual(await req.json(),{p_live_mode:true,p_payment_id:'998877'});
        queued++;
        return Response.json(true);
      }
      if (req.url==='https://api.mercadopago.com/oauth/token') {
        assert.equal((await req.json()).test_token,undefined);
        return Response.json({token_type:'Bearer',live_mode:true,user_id:'9988',public_key:'APP_USR-synthetic',
          access_token:'APP_USR-synthetic',refresh_token:'fixture-refresh',expires_in:3600});
      }
      if (req.url==='https://api.mercadopago.com/users/me') {
        return Response.json({id:'9988',country_id:'MX',tags:testSeller?['test_user']:[]});
      }
      if (req.url==='https://api.mercadopago.com/v1/chargebacks/70001') {
        assert.equal(req.headers.get('x-caller-id'),'9988');
        return Response.json({id:'70001',live_mode:true,currency:'MXN',collector_id:'9988',payments:['998877']});
      }
      posts++;
      throw Error('unexpected network');
    };
    const send=(body:Record<string,unknown>,key=secret)=>{
      const ts=String(Math.floor(Date.now()/1000));
      const sig=createHmac('sha256',key).update('id:998877;request-id:req1;ts:'+ts+';').digest('hex');
      return webhookHandler(new Request(webhook+'?type=payment&data.id=998877',{
        method:'POST',headers:{'content-type':'application/json','x-request-id':'req1','x-signature':'ts='+ts+',v1='+sig},
        body:JSON.stringify({type:'payment',data:{id:'998877'},live_mode:true,application_id:'123456',...body}),
      }));
    };
    assert.equal((await send({})).status,200);
    assert.equal((await send({},oauthRandom())).status,401);
    assert.equal((await send({live_mode:false})).status,400);
    assert.equal((await send({data:{id:'987'}})).status,400);
    assert.equal((await send({application_id:'123457'})).status,400);
    assert.equal(queued,1);
    const refresh=()=>exchangeOAuthToken({grant_type:'refresh_token',refresh_token:'fixture-refresh'});
    assert.equal((await refresh()).collector,'9988');
    const readCase=(mode:boolean)=>getMercadoPagoChargeback('APP_USR-synthetic','9988','70001',mode);
    assert.deepEqual((await readCase(true)).payments,['998877']);
    await assert.rejects(readCase(false),{code:'mercadopago_chargeback_mismatch'});
    testSeller=true;
    await assert.rejects(refresh(),{code:'mercadopago_seller_mismatch'});
    await assert.rejects(submitMercadoPagoSandboxPayment('APP_USR-fixture',{},'fixture'),{code:'mercadopago_sandbox_only'});
    Deno.env.set('ACTV_MP_LIVE_SERVICING_ORIGIN','https://wrong.invalid');
    assert.equal((await send({})).status,503);
    assert.equal(posts,0);
  } finally {
    globalThis.fetch=original;
    for (const [k,v] of saved) if(v===undefined) Deno.env.delete(k); else Deno.env.set(k,v);
  }
});
