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
  evidence.editionIsolation = await verifyEditionIsolation({ browser, appOrigin, apiUrl });
  evidence.statusResumeNavigation = await verifyStatusResumeNavigation({ browser, appOrigin, apiUrl });
  return evidence;
}

/** The original token remains in the fragment while a verified pending order
 * moves from its status page to the payment form using client navigation. */
export async function verifyStatusResumeNavigation({ browser, appOrigin, apiUrl }) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const orderId = '8ac616a8-73e4-49e9-9f4d-31744ac55e24';
  const orderToken = '0802d7f3-13ab-4cc6-80e5-b170a7380a77';
  const slug = 'synthetic-checkout-edition';
  const race = { id: '7870ccd4-f4c0-4719-9cdd-d7b49b85a594', slug, name: 'Synthetic resume race', available: 10,
    paymentProviders: ['stripe'], options: [{ id: 1, name: 'General', amountMinor: 35000, currency: 'MXN' }] };
  const pending = { status: 'pending', provider: 'stripe', amount: 35000, currency: 'MXN', folios: [], race, resumeInApp: true };
  const actions = [];
  const apiOrigin = new URL(apiUrl).origin;
  try {
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === appOrigin || ['blob:', 'data:'].includes(url.protocol)) return route.continue();
      if (url.origin !== apiOrigin || url.pathname !== '/functions/v1/actv-checkout') return route.abort('blockedbyclient');
      const headers = { 'access-control-allow-origin': appOrigin, 'access-control-allow-headers': 'authorization,apikey,content-type,x-client-info,x-region',
        'access-control-allow-methods': 'POST, OPTIONS' };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const body = request.postDataJSON();
      actions.push(body);
      if (body.action === 'event') return route.fulfill({ headers, json: { event: race } });
      assert.equal(body.orderId, orderId);
      assert.equal(body.orderToken, orderToken);
      if (body.action === 'status') return route.fulfill({ headers, json: pending });
      if (body.action === 'open_elements') return route.fulfill({ headers, json: { ...pending, status: 'issued', folios: ['017'] } });
      return route.fulfill({ status: 400, headers, json: { error: 'unexpected_action' } });
    });
    const page = await context.newPage();
    await page.goto(`${appOrigin}/registro/estado?orden=${orderId}#token=${orderToken}`);
    const link = page.getByRole('link', { name: 'Volver al pago', exact: true });
    await link.waitFor();
    await page.evaluate(() => { window.__actvResumeDocument = 'original'; });
    await link.click();
    await page.getByText('Folio 017',{ exact: true }).waitFor({ timeout: 15000 });
    assert.equal(await page.evaluate(() => window.__actvResumeDocument), 'original');
    const destination = new URL(page.url());
    assert.equal(destination.pathname, '/carreras/' + slug);
    assert.equal(destination.searchParams.get('orden'), orderId);
    assert.equal(new URLSearchParams(destination.hash.slice(1)).get('token'), orderToken);
    assert(actions.filter(action => action.action === 'status').length >= 2);
    assert.equal(actions.filter(action => action.action === 'open_elements').length, 1);
    // A provider full-document return contains the order UUID and Stripe's
    // own fields only. Recreate the storage written before confirmation.
    await page.evaluate(identity => {
      sessionStorage.setItem('actv:stripe-return:' + identity.slug, JSON.stringify(identity));
    }, {slug,orderId,orderToken});
    actions.length=0;
    await page.goto(appOrigin+'/carreras/'+slug+'?pago=retomar&orden='+orderId+'&payment_intent=pi_fixture&payment_intent_client_secret=pi_private_fixture&redirect_status=succeeded');
    await page.getByText('Folio 017',{exact:true}).waitFor({timeout:15000});
    assert.equal(await page.evaluate(()=>window.__actvResumeDocument),undefined);
    const providerReturn = new URL(page.url());
    assert.equal(providerReturn.searchParams.has('payment_intent'),false);
    assert.equal(providerReturn.searchParams.has('payment_intent_client_secret'),false);
    assert.equal(providerReturn.hash,'');
    assert.equal(actions.filter(action=>action.action==='status').length,1);
    assert.equal(actions.filter(action=>action.action==='open_elements').length,1);
    assert(actions.filter(action=>action.action!=='event').every(action=>action.orderId===orderId && action.orderToken===orderToken));
    // An unrelated order or an explicit malformed token must neither use
    // the original stored token nor open another reservation.
    for (const query of [
      '?pago=retomar&orden=7870ccd4-f4c0-4719-9cdd-d7b49b85a594&redirect_status=succeeded',
      '?pago=retomar&orden='+orderId+'#token=malicious',
    ]) {
      actions.length=0;
      await page.goto(appOrigin+'/carreras/'+slug+query);
      await page.getByText('No pudimos recuperar el pedido en curso.',{exact:true}).waitFor({timeout:15000});
      assert(actions.every(action=>action.action==='event'));
      assert.equal(await page.getByRole('button',{name:'Revisar inscripción'}).count(),0);
    }
    return { sameDocument: true, originalOrderPreserved: true, folioDisplayed: true, fullStripeReturnPreserved:true, mismatchedReturnDenied:true };
  } finally { await context.close(); }
}

export async function verifyReconnectScenario({ browser, appOrigin, apiUrl, provider, recoverAction, openAction, holdPoll }) {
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

export async function verifyEditionIsolation({ browser, appOrigin, apiUrl }) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
  const slug = 'synthetic-checkout-edition';
  const previousEvent = '7870ccd4-f4c0-4719-9cdd-d7b49b85a593';
  const currentEvent = '7870ccd4-f4c0-4719-9cdd-d7b49b85a594';
  const key = '0802d7f3-13ab-4cc6-80e5-b170a7380a77';
  const apiOrigin = new URL(apiUrl).origin;
  const requests = [];
  try {
    await context.addInitScript(({ slug, previousEvent, key }) => {
      if (new URL(location.href).searchParams.get('pago') === 'retomar') {
        sessionStorage.setItem('actv:race-payment:' + slug, JSON.stringify({ eventId: previousEvent, idempotencyKey: key, provider: 'stripe' }));
      }
    }, { slug, previousEvent, key });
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
        id: currentEvent, name: 'Synthetic current edition', available: 5, paymentProviders: ['stripe'],
        options: [{ id: 1, name: 'General', amountMinor: 35000, currency: 'MXN' }],
      } } });
      if (body.action === 'recover_elements') return route.fulfill({ status: 404, headers, json: { error: 'order_not_found' } });
      return route.fulfill({ status: 400, headers, json: { error: 'unexpected_action' } });
    });
    const page = await context.newPage();
    await page.goto(new URL('/carreras/' + slug + '?pago=retomar', appOrigin).href, { timeout: 30_000 });
    await page.getByText('Esta carrera cambió desde tu intento de pago.', { exact: false }).waitFor({ timeout: 15_000 });
    assert.equal(await page.getByRole('button', { name: 'Empezar inscripción' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Revisar inscripción' }).count(), 0);
    await page.getByRole('button', { name: 'Volver a consultar' }).click();
    await page.getByText('Esta carrera cambió desde tu intento de pago.', { exact: false }).waitFor({ timeout: 15_000 });
    const recoveries = requests.filter(({ action }) => action === 'recover_elements');
    assert.equal(recoveries.length, 2);
    assert(recoveries.every(request => request.eventId === previousEvent && request.idempotencyKey === key));
    assert(requests.every(({ action }) => ['event', 'recover_elements'].includes(action)));
    const newEditionLink = page.getByRole('link', { name: 'Inscribirme a la nueva edición en otra pestaña' });
    assert.equal(await newEditionLink.getAttribute('target'), '_blank');
    assert.match(await newEditionLink.getAttribute('rel'), /noopener/);
    assert.equal(await newEditionLink.getAttribute('href'), '/carreras/' + slug);
    const [newPage] = await Promise.all([context.waitForEvent('page'), newEditionLink.click()]);
    await newPage.getByRole('button', { name: 'Empezar inscripción' }).waitFor({ timeout: 15_000 });
    assert.equal(await newPage.evaluate(() => window.opener === null), true);
    assert.equal(await newPage.evaluate(slug => sessionStorage.getItem('actv:race-payment:' + slug), slug), null);
    // Browser's noopener creates a new independent browsing context and leaves the original attempt intact.
    assert.equal(await page.evaluate(slug => JSON.parse(sessionStorage.getItem('actv:race-payment:' + slug)).eventId, slug), previousEvent);
    return { existingReservationPreserved: true, crossEditionReservationBlocked: true, independentEditionLink: true };
  } finally {
    await context.close();
  }
}
