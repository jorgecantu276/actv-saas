import assert from 'node:assert/strict';
import test from 'node:test';
import { recoverStoredKitRequest } from '../../features/kit-handover/kit-handover-recovery.ts';

const request = 'synthetic-request';
const path = 'synthetic-event/synthetic-registration/synthetic-request.jpg';
const evidence = state => ({id:request, path, state});
function fixture(state='reserved', exists=true, result='committed') {
  const calls=[];
  const operations={
    reserve:async id=>{calls.push(['reserve',id]);return evidence(state);},
    exists:async object=>{calls.push(['exists',object]);return exists;},
    finalize:async id=>{calls.push(['finalize',id]);return evidence(result);},
    clear:id=>calls.push(['clear',id]),
  };
  return {calls,operations};
}

test('a stored photo after restart finalizes the same request without new evidence',async()=>{
  const f=fixture();
  assert.equal(await recoverStoredKitRequest(request,f.operations),true);
  assert.deepEqual(f.calls,[['reserve',request],['exists',path],['finalize',request]]);
});

test('a committed request recovers its original record without another finalize',async()=>{
  const f=fixture('committed');
  assert.equal(await recoverStoredKitRequest(request,f.operations),true);
  assert.deepEqual(f.calls,[['reserve',request]]);
});

test('a committed request survives repeated recovery until the operator acknowledges it',async()=>{
  const f=fixture('committed');
  assert.equal(await recoverStoredKitRequest(request,f.operations),true);
  assert.equal(await recoverStoredKitRequest(request,f.operations),true);
  assert.deepEqual(f.calls,[['reserve',request],['reserve',request]]);
});

test('missing photo retains the original identity without a false delivery',async()=>{
  const f=fixture('reserved',false);
  assert.equal(await recoverStoredKitRequest(request,f.operations),false);
  assert.deepEqual(f.calls,[['reserve',request],['exists',path]]);
});

test('a failed storage probe or lost finalize response preserves the request',async()=>{
  const probe=fixture();
  probe.operations.exists=async()=>{throw Error('storage unavailable');};
  await assert.rejects(recoverStoredKitRequest(request,probe.operations),/storage unavailable/);
  assert(!probe.calls.some(([action])=>['clear','finalize'].includes(action)));
  const finalize=fixture();
  finalize.operations.finalize=async()=>{throw Error('response lost');};
  await assert.rejects(recoverStoredKitRequest(request,finalize.operations),/response lost/);
  assert(!finalize.calls.some(([action])=>action==='clear'));
});

test('competing delivery is never treated as permission to hand over another kit',async()=>{
  const f=fixture('reserved',true,'rejected');
  await assert.rejects(recoverStoredKitRequest(request,f.operations),/encargado/);
  assert.deepEqual(f.calls,[['reserve',request],['exists',path],['finalize',request],['clear',request]]);
});

test('an unexpected reservation identity cannot clear the pending attempt',async()=>{
  const f=fixture();
  f.operations.finalize=async()=>({...evidence('committed'),id:'other-request'});
  await assert.rejects(recoverStoredKitRequest(request,f.operations),/no coincide/);
  assert(!f.calls.some(([action])=>action==='clear'));
});
