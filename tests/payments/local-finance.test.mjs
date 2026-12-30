import assert from 'node:assert/strict';
import test from 'node:test';
import { POST } from '../../app/api/local/finanzas/route.ts';
import target from '../../ops/staging-target.json' with { type: 'json' };

const url = 'https://' + target.supabaseProjectRef + '.supabase.co';

function request(action, headers = {}) {
  const body = JSON.stringify({ action });
  return new Request('http://127.0.0.1:43321/api/local/finanzas', {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'content-length': String(body.length),
      host: '127.0.0.1:43321', origin: 'http://127.0.0.1:43321',
      authorization: 'Bearer synthetic-user', ...headers,
    },
    body,
  });
}

function preview(t) {
  const original = process.env;
  process.env = { ...original, NODE_ENV: 'development', ACTV_PUBLIC_RACE_MODE: 'test',
    NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-public' };
  t.after(() => { process.env = original; });
}

test('local finance is unavailable outside the isolated development preview', async t => {
  preview(t);
  const upstream = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected call'); });
  for (const [field, value] of [['NODE_ENV', 'production'], ['ACTV_PUBLIC_RACE_MODE', 'live'],
    ['NEXT_PUBLIC_SUPABASE_URL', 'https://other.invalid'], ['NEXT_PUBLIC_SUPABASE_ANON_KEY', '']]) {
    const before = process.env[field];
    process.env[field] = value;
    assert.equal((await POST(request('list'))).status, 404);
    process.env[field] = before;
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('finance rejects foreign origins, missing sessions, oversized requests and writes before contacting the service', async t => {
  preview(t);
  const upstream = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected call'); });
  for (const headers of [{ origin: 'https://other.invalid' }, { host: 'other.invalid', origin: 'http://other.invalid' }]) {
    assert.equal((await POST(request('list', headers))).status, 403);
  }
  assert.equal((await POST(request('list', { authorization: '' }))).status, 401);
  assert.equal((await POST(request('list', { 'content-length': '32769' }))).status, 400);
  for (const action of ['refund', 'participant-refund', 'refund-mp-duplicate', 'unknown', null]) {
    assert.equal((await POST(request(action))).status, 400);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test('four finance reads preserve the user identity and return the service authorization decision without caching', async t => {
  preview(t);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ rows: [], liveMode: false }));
  for (const action of ['list', 'find', 'detail', 'outflows']) {
    const response = await POST(request(action, { cookie: 'ignored=yes' }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const [destination, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(destination, url + '/functions/v1/actv-admin-payments');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(options.headers, { authorization: 'Bearer synthetic-user', apikey: 'synthetic-public', 'Content-Type': 'application/json' });
    assert.deepEqual(JSON.parse(options.body), { action });
  }
  fetch.mock.mockImplementation(async () => Response.json({ error: 'forbidden' }, { status: 403 }));
  assert.equal((await POST(request('list'))).status, 403);
  fetch.mock.mockImplementation(async () => Response.json({ liveMode: true }));
  assert.equal((await POST(request('list'))).status, 502);
  fetch.mock.mockImplementation(async () => { throw Error('offline'); });
  assert.equal((await POST(request('list'))).status, 502);
});
