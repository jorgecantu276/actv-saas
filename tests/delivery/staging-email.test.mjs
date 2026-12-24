import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stagingEmailConfiguration, applyStagingEmail } from '../../scripts/releases/staging-email.mjs';

const environment = { ACTV_STAGING_SMTP_SENDER:'sender@actv.mx',ACTV_STAGING_SMTP_USER:'sender@actv.mx',
  ACTV_STAGING_SMTP_PASSWORD:'synthetic-password',SUPABASE_ACCESS_TOKEN:'synthetic-token' };
const stage = 'https://staging.actv.mx';
test('SMTP preparation requires explicit values and an approved domain', () => {
  assert.equal(stagingEmailConfiguration({}).missing.length,4);
  assert.throws(()=>stagingEmailConfiguration({...environment,ACTV_STAGING_SMTP_SENDER:'someone@example.invalid'}));
  assert.throws(()=>stagingEmailConfiguration({...environment,ACTV_STAGING_SMTP_HOST:'example.invalid'}));
  assert.throws(()=>stagingEmailConfiguration({...environment,ACTV_STAGING_SMTP_PORT:'25'}));
});
test('SMTP applies only to existing staging Auth and verifies settings without returning credentials', async () => {
  const calls=[];const original={site_url:stage,mailer_autoconfirm:false};let state={...original};
  const result=await applyStagingEmail(environment,async(url,request)=>{
    assert.equal(url,'https://api.supabase.com/v1/projects/fwbvbppwixzbearrlsza/config/auth');
    calls.push(request.method);
    if(request.method==='PATCH') {
      assert.deepEqual(Object.keys(JSON.parse(request.body)).sort(),['smtp_admin_email','smtp_host','smtp_pass','smtp_port','smtp_sender_name','smtp_user']);
      state={...state,...JSON.parse(request.body)};
    }
    return Response.json(state);
  });
  assert.deepEqual(calls,['GET','PATCH','GET']);
  assert.deepEqual(result,{stage:'fwbvbppwixzbearrlsza',settingsVerified:true,deliveryVerified:false});
  let denied=0;
  await assert.rejects(applyStagingEmail(environment,async()=>{denied++;return Response.json({...original,site_url:'https://actv.mx'});}),/Staging Auth origin/);
  assert.equal(denied,1);
  await assert.rejects(applyStagingEmail({},async()=>{throw Error('must not contact provider');}),/Fill the staging/);
});
