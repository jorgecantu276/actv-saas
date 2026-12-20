import assert from 'node:assert/strict';
import test from 'node:test';
import { missingPublicRaceResponse, publicRaceIsMissing } from '../../features/race-discovery/public-race-route.ts';

const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://test.example.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic', ACTV_PUBLIC_RACE_MODE: 'test' };

test('only an explicit null public projection is missing', async () => {
  const replies = [
    [null, 200, true],
    [{ slug: 'race', phase: 'scheduled', sales_paused: false }, 200, false],
    [{ slug: 'race', phase: 'scheduled', sales_paused: true }, 200, false],
    [{ slug: 'race', phase: 'postponed' }, 200, false],
    [{ slug: 'race', phase: 'cancelled' }, 200, false],
    [null, 503, false],
    [{ message: 'RPC not available' }, 404, false],
  ];
  for (const [body, status, missing] of replies) {
    const actual = await publicRaceIsMissing('race', env, async (url, init) => {
      assert.equal(url.href, 'https://test.example.invalid/rest/v1/rpc/actv_public_race_info');
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.deepEqual(JSON.parse(init.body), { p_slug: 'race', p_live_mode: false });
      return Response.json(body, { status });
    });
    assert.equal(actual, missing, `${JSON.stringify(body)} HTTP ${status}`);
  }
});

test('failed requests and malformed responses leave retry experience available', async () => {
  assert.equal(await publicRaceIsMissing('race', env, async () => { throw Error('unreachable'); }), false);
  assert.equal(await publicRaceIsMissing('race', env, async () => new Response('bad JSON')), false);
  assert.equal(await publicRaceIsMissing('race', {}, async () => { throw Error('must not request'); }), false);
});

test('404 response preserves status, avoids caching, and includes public recovery links', async () => {
  const response = missingPublicRaceResponse();
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
  const html = await response.text();
  assert.match(html, /Carrera no disponible/);
  assert.match(html, /href="\/carreras"/);
  assert.match(html, /href="\/mi-actv\?pedidos=1#pedidos"/);
  assert.match(html, /href="\/registro\/estado"/);
  assert.equal(await missingPublicRaceResponse('HEAD').text(), '');
});
