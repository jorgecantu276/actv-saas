import assert from 'node:assert/strict';

export async function verifyFinanceWorkspaceBrowser({ page, appOrigin, race }) {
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
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
  return { dedicatedViews: views.length, scopeLabel: true, sharedHeader: true, reload: true, history: true, mobileWidth: 320 };
}
