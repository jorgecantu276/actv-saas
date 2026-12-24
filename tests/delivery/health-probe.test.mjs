import { test } from 'node:test';
import assert from 'node:assert/strict';
import { operationalHealthResponse } from '../../lib/operational-health.ts';
import { probeConfiguration, probeHealth, probeHealthWithTransportRetry } from '../../ops/health-probe.mjs';

const sha = 'a'.repeat(40);
const token = 'synthetic-monitor-token-'.repeat(2);
const env = { ACTV_OPS_HEALTH_TOKEN: token, ACTV_PUBLIC_RACE_MODE:'test', ACTV_HEALTH_PROBE_ORIGIN:'https://sandbox.example.invalid',
  ACTV_HEALTH_EXPECTED_MODE:'sandbox', ACTV_HEALTH_EXPECTED_SHA:sha };
const identity = { sourceSha:sha, releaseId:'synthetic' };
const observedAt = '2026-12-18T22:00:00Z';
const now = () => Date.parse(observedAt);
const emptyBacklog = { provider_orders_overdue:0, expired_orders_without_provider_reference:0, orders_require_review:0,
  mercadopago_attempts_overdue:0, mercadopago_lookup_unmatched_overdue:0,
  oldest_provider_order_age_seconds:null, oldest_expired_without_provider_reference_seconds:null, oldest_review_order_age_seconds:null };
const healthy = { mode:'sandbox', observed_at:observedAt, sample_age_seconds:30, signals:[],status:'healthy', ignored:'personal data never returned', backlog:emptyBacklog };
const config = probeConfiguration(env);
const request = (credential=token) => new Request(config.endpoint,{headers:{authorization:`Bearer ${credential}`}});
const fetcher = (overrides, data = healthy) => async (url, init) => {
  assert.equal(url.href,config.endpoint.href);
  assert.equal(init.headers.Authorization,`Bearer ${token}`);
  assert.equal(init.redirect,'error');
  return operationalHealthResponse(request(),{ env, identity,...overrides, loadSummary: async live => { assert.equal(live,false); return data; } });
};

test('dedicated monitor secret gates the database and cannot be returned', async () => {
  let queried = false;
  for (const missing of [request('incorrect'),new Request(config.endpoint)]) {
    const response=await operationalHealthResponse(missing,{env,identity,loadSummary:async()=>{queried=true;return healthy;}});
    assert.equal(response.status,401);
    assert.deepEqual(await response.json(),{status:'unauthorized'});
  }
  assert.equal(queried,false);
  const response=await fetcher({})(config.endpoint,{headers:{Authorization:`Bearer ${token}`},redirect:'error'});
  assert.equal(response.headers.get('cache-control'),'no-store, max-age=0');
  assert.deepEqual(await response.json(),{status:'healthy',mode:'sandbox',observedAt,sampleAgeSeconds:30,signals:[],build:identity,backlog:emptyBacklog});
});

test('fresh worker heartbeat cannot hide overdue provider orders or unresolved attempts', async () => {
  const backlog={...emptyBacklog,provider_orders_overdue:11,expired_orders_without_provider_reference:6,
    orders_require_review:6,mercadopago_attempts_overdue:10,mercadopago_lookup_unmatched_overdue:8,
    oldest_provider_order_age_seconds:86400,oldest_expired_without_provider_reference_seconds:9000,oldest_review_order_age_seconds:92000};
  const degraded={...healthy,status:'degraded',signals:['provider_orders_overdue','orders_require_review','mercadopago_attempts_overdue','mercadopago_lookup_unmatched_overdue'],
    backlog:{...backlog,order_id:'private',buyer_email:'private@example.invalid'}};
  const response=await fetcher({},degraded)(config.endpoint,{headers:{Authorization:`Bearer ${token}`},redirect:'error'});
  assert.equal(response.status,503);
  assert.deepEqual((await response.json()).backlog,backlog);
  const probe=await probeHealth(config,fetcher({},degraded),now);
  assert.equal(probe.ok,false);
  assert.deepEqual(probe.signals,degraded.signals);
  assert.deepEqual(probe.backlog,backlog);
  const inconsistent=await probeHealth(config,fetcher({}, {...healthy,backlog}),now);
  assert.equal(inconsistent.ok,false);
  assert.deepEqual(inconsistent.signals,degraded.signals);
  assert.equal((await probeHealth(config,fetcher({}, {...healthy,backlog:{...emptyBacklog,expired_orders_without_provider_reference:3}}),now)).ok,true);
  const malformed={...degraded,backlog:{...backlog,provider_orders_overdue:'private'}};
  assert.deepEqual((await probeHealth(config,fetcher({},malformed),now)).signals,['health_database_unavailable']);
});

test('independent monitor catches stale build, crashed sampler and lost application', async () => {
  assert.equal((await probeHealth(config,fetcher({}),now)).ok,true);
  assert.deepEqual((await probeHealth(config,fetcher({identity:{...identity,sourceSha:'b'.repeat(40)}}),now)).signals,['release_or_mode_mismatch']);
  const degraded={...healthy,status:'degraded',signals:['health_sampler_stale','stripe_reconciliation_failed'],sample_age_seconds:300};
  assert.deepEqual((await probeHealth(config,fetcher({},degraded),now)).signals,degraded.signals);
  assert.deepEqual((await probeHealth(config,fetcher({},{...healthy,sample_age_seconds:500}),now)).signals,['health_sampler_stale']);
  const inconsistent = await operationalHealthResponse(request(),{env,identity,loadSummary:async()=>({...healthy,sample_age_seconds:-61})});
  assert.equal(inconsistent.status,503);
  assert.deepEqual((await inconsistent.json()).signals,['health_sampler_stale']);
  const staleResponse = await probeHealth(config,async()=>Response.json({status:'healthy',mode:'sandbox',observedAt,
    sampleAgeSeconds:500,signals:[],build:identity,backlog:emptyBacklog}),now);
  assert.deepEqual(staleResponse.signals,['stale_health_response']);
  assert.deepEqual((await probeHealth(config,async()=>{throw new Error('failed');},now)).signals,['application_unreachable']);
  assert.deepEqual((await probeHealth(config,async()=>new Response('unauthorized',{status:401}),now)).signals,['http_401']);
});

test('bad configuration and database failures fail closed without sharing identifiers', async () => {
  assert.throws(()=>probeConfiguration({...env,ACTV_HEALTH_PROBE_ORIGIN:'http://other.example.invalid'}));
  assert.throws(()=>probeConfiguration({...env,ACTV_HEALTH_EXPECTED_SHA:''}));
  const unavailable=await operationalHealthResponse(request(),{env,identity,loadSummary:async()=>{throw new Error('private');}});
  assert.equal(unavailable.status,503);
  assert.deepEqual((await unavailable.json()).signals,['health_database_unavailable']);
  const missingMode=await operationalHealthResponse(request(),{env:{...env,ACTV_PUBLIC_RACE_MODE:''},identity,loadSummary:async()=>healthy});
  assert.equal(missingMode.status,503);
  const malformed=await operationalHealthResponse(request(),{env,identity,loadSummary:async()=>({...healthy,signals:['private@email.invalid']})});
  assert.equal(malformed.status,503);
});

test('independent monitor retries transport failures only and preserves degraded health', async () => {
  const waits=[];
  let calls=0;
  const degraded={...healthy,status:'degraded',signals:['stripe_reconciliation_failed']};
  const retry=await probeHealthWithTransportRetry(config,async(...args)=>{
    if (++calls===1) throw new Error('transient transport failure');
    return fetcher({},degraded)(...args);
  },now,async ms=>{ waits.push(ms); });
  assert.equal(retry.ok,false);
  assert.deepEqual(retry.signals,degraded.signals);
  assert.equal(calls,2);assert.deepEqual(waits,[2000]);
  calls=0;waits.length=0;
  const down=await probeHealthWithTransportRetry(config,async()=>{calls++;throw new Error('unreachable');},now,async ms=>{waits.push(ms);});
  assert.deepEqual(down.signals,['application_unreachable']);assert.equal(calls,3);assert.deepEqual(waits,[2000,4000]);
  calls=0;waits.length=0;
  const unauthorized=await probeHealthWithTransportRetry(config,async()=>{calls++;return new Response('Unauthorized',{status:401});},now,async ms=>{waits.push(ms);});
  assert.deepEqual(unauthorized.signals,['http_401']);assert.equal(calls,1);assert.deepEqual(waits,[]);
});
