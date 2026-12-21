import assert from 'node:assert/strict';
import test from 'node:test';
import { publicRaceLookup, encodePublicRaceMetadata, decodePublicRaceMetadata } from '../../features/race-discovery/public-race-route.ts';

test('metadata reuses a bounded request-local projection of one public race', async () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://synthetic.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic' };
  const lookup = await publicRaceLookup('demo',env,async (_url, init) => {
    assert.deepEqual(JSON.parse(init.body),{p_slug:'demo',p_live_mode:false});
    return Response.json({slug:'demo',name:'Sábado de carrera',date:'2026-12-20',description:'large'.repeat(500),image_url:'/historico/carrera.jpg'});
  });
  const encoded = encodePublicRaceMetadata(lookup);
  assert.deepEqual(decodePublicRaceMetadata(encoded,'demo'), {
    slug:'demo',name:'Sábado de carrera',date:'2026-12-20',image_url:'/historico/carrera.jpg',
  });
  assert.equal(decodePublicRaceMetadata(encoded,'other'),null);
  assert.equal(decodePublicRaceMetadata('invalid','demo'),null);
  assert.equal(encodePublicRaceMetadata({kind:'unavailable'}),'null');
});
