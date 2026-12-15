import assert from 'node:assert/strict';

export async function verifyCheckoutReconnect({ browser, appOrigin, apiUrl }) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const apiOrigin = new URL(apiUrl).origin;
  const slug = 'synthetic-checkout-reconnect';
  const orderId = '8ac616a8-73e4-49e9-9f4d-31744ac55e24';
  const orderToken = 'synthetic-order-recovery-token';
  const pending = { status: 'pending', provider: 'stripe', amount: 35000, currency: 'MXN', folios: [] };
  const requests = [];
  let opens = 0;

  try {
    await context.addInitScript(({ slug }) => {
      sessionStorage.setItem('actv:race-payment:' + slug, JSON.stringify({
        eventId: '7870ccd4-f4c0-4719-9cdd-d7b49b85a593',
        idempotencyKey: '0802d7f3-13ab-4cc6-80e5-b170a7380a77',
        provider: 'stripe',
      }));
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...args) => {
        if (delay !== 4000) return schedule(callback, delay, ...args);
        // Keep the ordinary backoff from winning the race against reconnect.
        document.documentElement.dataset.checkoutBackoffScheduled = 'true';
        return schedule(callback, 60_000, ...args);
      };
    }, { slug });
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === appOrigin || ['blob:', 'data:'].includes(url.protocol)) return route.continue();
      if (url.origin !== apiOrigin || url.pathname !== '/functions/v1/actv-checkout') return route.abort('blockedbyclient');
      const headers = {
        'access-control-allow-origin': appOrigin,
        'access-control-allow-headers': 'authorization,apikey,content-type,x-client-info,x-region',
        'access-control-allow-methods': 'POST, OPTIONS',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const body = request.postDataJSON();
      requests.push(body);
      if (body.action === 'event') return route.fulfill({ headers, json: { event: {
        id: '7870ccd4-f4c0-4719-9cdd-d7b49b85a593',
        name: 'Synthetic recovery race', date: '2026-12-20', available: 4, paymentProviders: ['stripe'],
        options: [{ id: 1, name: 'Test package', amountMinor: 35000, currency: 'MXN' }],
      } } });
      if (body.action === 'recover_elements') return route.fulfill({ headers, json: { ...pending, orderId, orderToken } });
      if (body.action === 'open_elements') {
        opens++;
        return route.fulfill({ headers, json: opens <= 2 ? pending : { ...pending, status: 'issued', folios: ['017'] } });
      }
      return route.fulfill({ status: 400, headers, json: { error: 'unexpected_action' } });
    });
    const page = await context.newPage();
    await page.goto(new URL('/carreras/' + slug, appOrigin).href, { timeout: 90_000 });
    await page.locator('html[data-checkout-backoff-scheduled="true"]').waitFor({ state: 'attached', timeout: 30_000 });
    assert.equal(opens, 2, 'Opening the original order and polling scheduled a backoff');
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
    });
    await page.getByText('Folio 017', { exact: true }).waitFor({ timeout: 15_000 });
    const orderChecks = requests.filter(({ action }) => action === 'open_elements');
    assert.equal(orderChecks.length, 3, 'Two online events trigger only one new order check');
    assert(orderChecks.every(request => request.orderId === orderId && request.orderToken === orderToken));
    assert.equal(requests.filter(({ action }) => action === 'recover_elements').length, 1);
    assert(requests.every(({ action }) => ['event', 'recover_elements', 'open_elements'].includes(action)));
    return { sameOrder: true, reconnectChecks: 1, folioDisplayed: true };
  } finally {
    await context.close();
  }
}
