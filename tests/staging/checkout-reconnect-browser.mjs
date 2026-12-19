import assert from 'node:assert/strict';

export async function verifyCheckoutReconnect({ browser, appOrigin, apiUrl }) {
  const missingRace = '/carreras/synthetic-checkout-missing-route';
  const missing = await fetch(new URL(missingRace, appOrigin), { redirect: 'manual' });
  assert.equal(missing.status, 404, 'an absent public race must return a document-level 404');
  assert.match(await missing.text(), /Carrera no disponible/);
  const recovery = await fetch(new URL(missingRace + '?pago=retomar', appOrigin), { redirect: 'manual' });
  assert.equal(recovery.status, 200, 'payment recovery must remain accessible for a no-longer-public race');
  assert.match(await recovery.text(), /noindex, nofollow/, 'private payment recovery must be excluded from indexing');
  const evidence = { missingRace404: true, recoveryAvailableForMissingRace: true };
  for (const [provider, recoverAction, openAction] of [
    ['stripe', 'recover_elements', 'open_elements'],
    ['mercadopago', 'recover_mp', 'open_mp'],
  ]) {
    evidence[provider] = {
      duringBackoff: await verifyReconnectScenario({ browser, appOrigin, apiUrl, provider, recoverAction, openAction, holdPoll: false }),
      duringPoll: await verifyReconnectScenario({ browser, appOrigin, apiUrl, provider, recoverAction, openAction, holdPoll: true }),
    };
  }
  return evidence;
}

async function verifyReconnectScenario({ browser, appOrigin, apiUrl, provider, recoverAction, openAction, holdPoll }) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const apiOrigin = new URL(apiUrl).origin;
  const slug = 'synthetic-checkout-reconnect';
  const orderId = '8ac616a8-73e4-49e9-9f4d-31744ac55e24';
  const orderToken = 'synthetic-order-recovery-token';
  const pending = { status: 'pending', provider, amount: 35000, currency: 'MXN', folios: [] };
  const requests = [];
  const pollReached = Promise.withResolvers();
  const pendingPoll = Promise.withResolvers();
  let opens = 0;

  try {
    await context.addInitScript(({ slug, provider }) => {
      sessionStorage.setItem('actv:race-payment:' + slug, JSON.stringify({
        eventId: '7870ccd4-f4c0-4719-9cdd-d7b49b85a593',
        idempotencyKey: '0802d7f3-13ab-4cc6-80e5-b170a7380a77',
        provider,
      }));
      const schedule = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...args) => {
        if (delay !== 4000) return schedule(callback, delay, ...args);
        // Keep the ordinary backoff from winning the race against reconnect.
        document.documentElement.dataset.checkoutBackoffScheduled = 'true';
        return schedule(callback, 60_000, ...args);
      };
    }, { slug, provider });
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
        name: 'Synthetic recovery race', date: '2026-12-20', available: 4, paymentProviders: [provider],
        options: [{ id: 1, name: 'Test package', amountMinor: 35000, currency: 'MXN' }],
      } } });
      if (body.action === recoverAction) return route.fulfill({ headers, json: { ...pending, orderId, orderToken } });
      if (body.action === openAction) {
        opens++;
        const pollNumber = opens;
        if (holdPoll && pollNumber === 2) {
          pollReached.resolve();
          await pendingPoll.promise;
        }
        return route.fulfill({ headers, json: pollNumber <= 2 ? pending : { ...pending, status: 'issued', folios: ['017'] } });
      }
      return route.fulfill({ status: 400, headers, json: { error: 'unexpected_action' } });
    });
    const page = await context.newPage();
    let openRequests = 0;
    const pollStarted = page.waitForRequest(request => request.method() === 'POST' &&
      request.url() === apiOrigin + '/functions/v1/actv-checkout' &&
      request.postDataJSON()?.action === openAction && ++openRequests === 2, { timeout: 30_000 });
    await Promise.all([pollStarted, page.goto(new URL('/carreras/' + slug + '?pago=retomar', appOrigin).href, { timeout: 30_000 })]);
    if (holdPoll) {
      await pollReached.promise;
    } else {
      await page.locator('html[data-checkout-backoff-scheduled="true"]').waitFor({ state: 'attached', timeout: 15_000 });
    }
    await page.evaluate(() => {
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    if (holdPoll) assert.equal(opens, 2, provider + ': reconnect must wait for the pending poll to finish');
    pendingPoll.resolve();
    await page.getByText('Folio 017', { exact: true }).waitFor({ timeout: 15_000 });
    const orderChecks = requests.filter(({ action }) => action === openAction);
    assert.equal(orderChecks.length, 3, provider + ': two online events trigger only one new order check');
    assert(orderChecks.every(request => request.orderId === orderId && request.orderToken === orderToken));
    assert.equal(requests.filter(({ action }) => action === recoverAction).length, 1);
    assert(requests.every(({ action }) => ['event', recoverAction, openAction].includes(action)));
    return { sameOrder: true, reconnectChecks: 1, folioDisplayed: true };
  } finally {
    pendingPoll.resolve();
    await context.close();
  }
}
