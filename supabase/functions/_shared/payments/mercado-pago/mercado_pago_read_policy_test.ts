import assert from 'node:assert/strict';
import { MercadoPagoReadError, requestMercadoPago, submitMercadoPagoSandboxRefund } from './mercado-pago.ts';
import { HttpError } from '../../http.ts';

Deno.test('lookup failures classify seller action, resource lag, throttling and provider outages without replay', async () => {
  const original = globalThis.fetch;
  const originalWarn = console.warn;
  const logs: string[] = [];
  console.warn = value => logs.push(String(value));
  try {
    for (const [status, hint, code, wait] of [
      [401, '', 'mercadopago_seller_authorization_required', 3600],
      [403, '', 'mercadopago_seller_authorization_required', 3600],
      [404, '', 'mercadopago_resource_pending', null],
      [429, '120', 'mercadopago_rate_limited', 120],
      [429, '999999', 'mercadopago_rate_limited', 3600],
      [429, 'invalid', 'mercadopago_rate_limited', 60],
      [400, '', 'mercadopago_lookup_rejected', 3600],
      [503, '', 'mercadopago_provider_unavailable', null],
    ] as const) {
      let calls = 0;
      globalThis.fetch = () => {
        calls++;
        return Promise.resolve(new Response('private provider response', { status, headers: {
          'x-request-id': 'mp_trace_1', 'Retry-After': hint,
        } }));
      };
      await assert.rejects(requestMercadoPago('TEST-private', '/v1/payments/91234'), (error: unknown) => {
        assert(error instanceof MercadoPagoReadError);
        assert.equal(error.code, code);
        assert.equal(error.retryAfterSeconds, wait);
        assert.equal(error.providerRequestId, 'mp_trace_1');
        return true;
      });
      assert.equal(calls, 1);
      assert.equal(JSON.parse(logs.at(-1)!).paymentReference, '91234');
    }
    const requestId = '33333333-3333-4333-8333-333333333333';
    let posts = 0;
    globalThis.fetch = (_input, init) => {
      assert.equal(init?.method, 'POST');
      assert.equal(new Headers(init?.headers).get('X-Idempotency-Key'), requestId);
      posts++;
      return Promise.resolve(new Response('{}', { status: 429, headers: {
        'Retry-After': '120', 'x-request-id': 'TEST-private',
      } }));
    };
    await assert.rejects(submitMercadoPagoSandboxRefund('TEST-private', '91234', { amount: 1 }, requestId),
      (error: unknown) => error instanceof HttpError && !(error instanceof MercadoPagoReadError));
    assert.equal(posts, 1);
    assert(logs.some(row => JSON.parse(row).requestReference === requestId && JSON.parse(row).providerRequestId === null));
    assert(!logs.join('').includes('private'));
  } finally {
    globalThis.fetch = original;
    console.warn = originalWarn;
  }
});
