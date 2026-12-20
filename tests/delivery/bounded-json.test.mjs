import assert from 'node:assert/strict';
import test from 'node:test';
import { BodyTooLarge, boundedJson } from '../../shared/http/bounded-json.ts';

test('bounded JSON preserves UTF-8 and rejects oversized streaming bodies', async () => {
  const text = JSON.stringify({ name: 'México' });
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
  const request = new Request('https://example.invalid', { method: 'POST', body: stream, duplex: 'half' });
  assert.deepEqual(await boundedJson(request, bytes.length), { name: 'México' });

  let canceled = false;
  const oversized = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(5)); },
    cancel() { canceled = true; },
  });
  await assert.rejects(boundedJson(new Request('https://example.invalid', {
    method: 'POST', body: oversized, duplex: 'half',
  }), 8), BodyTooLarge);
  assert.equal(canceled, true);
  await assert.rejects(boundedJson(new Request('https://example.invalid', {
    method: 'POST', headers: { 'content-length': '20' }, body: '{}',
  }), 8), BodyTooLarge);
});
