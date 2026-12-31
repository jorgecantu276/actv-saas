import assert from 'node:assert/strict';
import { evidenceCleanupHandler } from './index.ts';

Deno.test('cleanup claim failure writes a negative worker heartbeat and rejects unauthorized requests', async () => {
  const variables = { ACTV_STRIPE_MODE:'test',ACTV_EVIDENCE_CLEANUP_SECRET:'synthetic-cleanup-auth-1234567890',
    SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-service-key' };
  const saved = new Map(Object.keys(variables).map(name=>[name,Deno.env.get(name)]));
  const fetcher = globalThis.fetch;
  const calls: unknown[] = [];
  try {
    for (const [key,value] of Object.entries(variables)) Deno.env.set(key,value);
    globalThis.fetch = async (input,init)=>{
      const request=new Request(input,init),path=new URL(request.url).pathname;
      if (path.endsWith('/actv_evidence_claim_cleanup')) return Response.json({code:'XX000',message:'synthetic DB failure'},{status:500});
      assert(path.endsWith('/actv_record_worker_health'));
      calls.push(await request.json());
      return Response.json(null);
    };
    const run=(token:string)=>evidenceCleanupHandler(new Request('https://fixture.invalid',{method:'POST',headers:{authorization:`Bearer ${token}`}}));
    assert.equal((await run('wrong')).status,401);
    assert.deepEqual(calls,[]);
    assert.equal((await run(variables.ACTV_EVIDENCE_CLEANUP_SECRET)).status,503);
    assert.deepEqual(calls,[{p_live_mode:false,p_worker:'kit_evidence_cleanup',p_healthy:false}]);
  } finally {
    globalThis.fetch=fetcher;
    for (const [key, value] of saved) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
});
