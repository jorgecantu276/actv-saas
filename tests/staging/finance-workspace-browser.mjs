import assert from 'node:assert/strict';

export async function verifyFinanceWorkspaceBrowser({ page, appOrigin, race, cashierContext }) {
  const scoped = '/pdv/finanzas?evento=' + encodeURIComponent(race) + '&volver=reportes';
  const originalViewport = page.viewportSize();
  await page.goto(appOrigin + scoped, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const nav = page.getByRole('navigation', { name: 'Operaciones de pagos' });
  const heading = page.getByRole('heading', { level: 1 });
  await nav.waitFor();
  await heading.filter({ hasText: 'Revisar cobros' }).waitFor();
  const header = await page.locator('[data-actv-masthead]').elementHandle();
  assert(header);
  const views = [
    ['Movimientos', 'movimientos', 'Movimientos'],
    ['Incidencias', 'incidencias', 'Incidencias'],
    ['Histórico', 'historico', 'Registro histórico'],
    ['Pagos', 'cobros', 'Revisar cobros'],
  ];
  async function verify([label, hash, title], sameHeader = true) {
    await page.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
    await page.waitForURL(appOrigin + scoped + '#' + hash);
    assert.equal(await nav.getByRole('button', { name: label, exact: true }).getAttribute('aria-pressed'), 'true');
    assert.equal(await nav.locator('[aria-pressed="true"]').count(), 1);
    if (sameHeader) assert(await header.evaluate(node => node === document.querySelector('[data-actv-masthead]')), `Finance header persisted in ${label}`);
    if (hash === 'movimientos' || hash === 'incidencias') assert(await page.getByText('Todas las carreras del entorno', { exact: true }).isVisible());
    assert.equal(await page.getByRole('link', { name: 'Volver a Reportes', exact: true }).getAttribute('href'), '/pdv/reportes?evento=' + encodeURIComponent(race));
  }
  try {
    for (const view of views) {
      await nav.getByRole('button', { name: view[0], exact: true }).click();
      await verify(view);
    }
    await page.goBack();
    await verify(views[2]);
    await page.goForward();
    await verify(views[3]);
    await page.setViewportSize({ width: 320, height: 680 });
    await nav.getByRole('button', { name: 'Incidencias', exact: true }).click();
    await verify(views[1]);
    const refresh = page.getByRole('button', { name: 'Actualizar', exact: true });
    assert.equal(await refresh.evaluate(node => getComputedStyle(node).whiteSpace), 'nowrap');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await verify(views[1], false);
    const dashboardPath = '/operaciones/mantenimiento';
    const healthResult = page.waitForResponse(response => response.url() === appOrigin + '/api/maintenance' && response.status() === 200);
    await nav.getByRole('link', { name: 'Mantenimiento' }).click();
    const read = await healthResult;
    const data = await read.json();
    assert.equal(data.health.mode, 'sandbox');
    assert.equal(typeof data.sales.paused, 'boolean');
    assert.equal(data.monitor.state, 'unknown');
    assert.match(read.headers()['cache-control'], /no-store/);
    await page.getByRole('heading', { name: 'Cola de pagos' }).waitFor();
    assert(await page.getByText(data.sales.paused ? 'Pausadas' : 'Abierto', { exact: true }).isVisible());
    const countRow = page.locator('dt').filter({ hasText: 'Órdenes en revisión' }).locator('..').locator('dd');
    assert.equal(await countRow.locator('span').textContent(), String(data.health.backlog.orders_require_review));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.equal((await page.request.get(appOrigin + '/api/maintenance')).status(), 401);
    const firstOrder = page.getByRole('link',{name:'Revisar pedido'}).first();
    await firstOrder.waitFor();
    const target = new URL(await firstOrder.getAttribute('href'),appOrigin);
    assert.equal(target.pathname,'/pdv/finanzas');
    assert.match(target.searchParams.get('orden'),/^[a-f0-9-]{36}$/);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: '.verification/maintenance-mobile.png', animations: 'disabled' });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: '.verification/maintenance-dashboard.png', fullPage: true });
    await page.getByRole('link', { name: 'Abrir incidencias de pagos' }).click();
    await page.waitForURL(appOrigin + '/pdv/finanzas#incidencias');
    await page.getByRole('heading', { level: 1, name: 'Incidencias', exact: true }).waitFor();
    assert.equal(await nav.getByRole('button', { name: 'Incidencias', exact: true }).getAttribute('aria-pressed'), 'true');
    const cashierPage = await cashierContext.newPage();
    try {
      const denial = cashierPage.waitForResponse(response => response.url() === appOrigin + '/api/maintenance');
      await cashierPage.goto(appOrigin + dashboardPath);
      assert.equal((await denial).status(), 403);
      await cashierPage.getByText('Se requiere una cuenta administradora.', { exact: false }).waitFor();
      assert.equal(await cashierPage.getByRole('heading', { name: 'Cola de pagos' }).count(), 0);
    } finally { await cashierPage.close(); }
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
  return { dedicatedViews: views.length, scopeLabel: true, sharedHeader: true, reload: true, history: true, mobileWidth: 320,
    maintenance: { managerRead: true, anonymousDenied: true, cashierDenied: true, backendCounts: true, incidentDrillDown: true } };
}
