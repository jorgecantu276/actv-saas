import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// Real local GoTrue and PostgREST requests. The SQL contract separately tests
// publication and withdrawal, so this suite does not modify policy revisions.
export async function verifyPrivacyCaptureContracts(context, retained) {
  assert.equal(new URL(context.apiUrl).hostname, '127.0.0.1');
  const options = {auth:{persistSession:false,autoRefreshToken:false}};
  const visitor = () => createClient(context.apiUrl, context.anonKey, options);
  const admin = createClient(context.apiUrl, context.serviceKey, options);
  const {db} = context;
  const password = 'Synthetic-Aa1!-' + randomUUID();
  const newEmail = tag => `capture-${tag}-${randomUUID()}@example.invalid`;
  const signupEmail = newEmail('signup');
  const otpEmail = newEmail('otp');
  const adminEmail = newEmail('admin');
  const quote = {p_id:randomUUID(),p_name:'Cliente sintético',p_company:'',p_email:newEmail('quote'),
    p_phone:'8685550100',p_event_name:'Carrera sintética',p_event_date:null,p_attendees:10,p_details:''};
  const setSandbox = enabled => db.query('update actv_payments.public_capture_configuration set sandbox_enabled=$1 where singleton',[enabled]);
  try {
    await setSandbox(false);
    const before = await visitor().rpc('actv_public_capture_status');
    assert.equal(before.error,null);
    assert.deepEqual(before.data,{sandbox_enabled:false,allowed:false});

    const signup = await visitor().auth.signUp({email:signupEmail,password,options:{data:{sandbox_enabled:true}}});
    assert(signup.error,'Direct Auth sign-up unexpectedly created an identity');
    const otp = await visitor().auth.signInWithOtp({email:otpEmail,options:{shouldCreateUser:true,data:{sandbox_enabled:true}}});
    assert(otp.error,'Direct OTP unexpectedly created an identity');
    const trustedAdmin = await admin.auth.admin.createUser({email:adminEmail,password,email_confirm:true,
      app_metadata:{actv_staff_identity:true}});
    assert(trustedAdmin.error,'New administrator-provisioned identity bypassed notice');
    const missing = await db.query('select count(*)::int as count from auth.users where email=any($1)',[[signupEmail,otpEmail,adminEmail]]);
    assert.equal(missing.rows[0].count,0,'Blocked Auth requests persisted data');
    const directQuote = await visitor().rpc('actv_submit_quote_request',quote);
    assert.equal(directQuote.error?.code,'42501','Anonymous quote RPC must be denied');
    const rejectedQuote = await admin.rpc('actv_submit_quote_request',quote);
    assert.equal(rejectedQuote.error?.code,'23514','Admitted quote capture must fail closed');
    assert.equal((await db.query('select count(*)::int as count from actv_payments.quote_requests where id=$1',[quote.p_id])).rows[0].count,0);

    // Existing user access and recovery remain available during withdrawal.
    const existing = visitor();
    const signedIn = await existing.auth.signInWithPassword({email:retained.manager.email,password:retained.manager.password});
    assert.equal(signedIn.error,null);
    assert.equal(signedIn.data.user.id,retained.manager.id);
    const recovered = await visitor().auth.resetPasswordForEmail(retained.manager.email);
    assert.equal(recovered.error,null);

    await setSandbox(true);
    const enabled = await visitor().rpc('actv_public_capture_status');
    assert.equal(enabled.error,null);
    assert.deepEqual(enabled.data,{sandbox_enabled:true,allowed:true});
    const allowed = await visitor().auth.signUp({email:newEmail('sandbox'),password});
    assert.equal(allowed.error,null);
    assert(allowed.data.user?.id);
    const acceptedQuote = await admin.rpc('actv_submit_quote_request',quote);
    assert.equal(acceptedQuote.error,null);
    assert.equal(acceptedQuote.data,true);
    await setSandbox(false);
    const retry = await admin.rpc('actv_submit_quote_request',quote);
    assert.equal(retry.error,null);
    assert.equal(retry.data,true,'Original quote idempotency must survive the closed gate');
    return {directSignupDenied:true,otpSignupDenied:true,adminCreationDenied:true,
      existingSigninAndRecovery:true,sandboxSignupAndQuote:true,exactQuoteRetry:true};
  } finally {
    await setSandbox(true);
  }
}
