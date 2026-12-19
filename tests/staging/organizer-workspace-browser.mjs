import assert from 'node:assert/strict';

/** Exercise the organizer's real, read-only navigation with the authenticated
 * disposable organizer and event already prepared by operations-browser. */
export async function verifyOrganizerWorkspaceBrowser({ page, appOrigin, race, raceName }) {
  const eventPath = '/organizadores?evento=' + encodeURIComponent(race);
  const settingsPath = '/operaciones?evento=' + encodeURIComponent(race) + '&vista=configuracion';

  await page.goto(appOrigin + '/organizadores');
  const raceLink = page.getByRole('link', { name: raceName, exact: true });
  await raceLink.waitFor();
  assert.equal(await raceLink.getAttribute('href'), eventPath);
  await raceLink.click();
  await page.waitForURL(appOrigin + eventPath);
  await page.getByRole('heading', { name: 'Resumen de la carrera', exact: true }).waitFor();

  const folios = page.getByRole('link', { name: 'Consultar folios', exact: true });
  const settings = page.getByRole('link', { name: 'Configurar carrera', exact: true });
  assert.equal(await folios.getAttribute('href'), '/operaciones?evento=' + encodeURIComponent(race));
  assert.equal(await settings.getAttribute('href'), settingsPath);
  await settings.click();
  await page.waitForURL(appOrigin + settingsPath);
  await page.getByRole('heading', { name: 'Configuración de la carrera', exact: true }).waitFor();

  const billingSettings = page.locator('summary').filter({ hasText: 'Entorno de cobro y publicación' });
  const billing = page.getByRole('link', { name: 'Conexión y estado de cobros', exact: true });
  if (!(await billing.isVisible())) await billingSettings.click();
  await billing.click();
  await page.waitForURL(appOrigin + eventPath + '&reanudar=1');
  await page.getByRole('heading', { name: 'Proveedor de pago del organizador', exact: true }).waitFor();
  await page.getByRole('heading', { name: /^Cobros con (Stripe|Mercado Pago de prueba)$/ }).waitFor();
  assert.equal(await page.getByRole('radio', { name: 'Stripe', exact: true }).count(), 1);
  assert.equal(await page.getByRole('radio', { name: 'Mercado Pago de prueba', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Guardar proveedor', exact: true }).count(), 0);

  await page.goto(appOrigin + settingsPath);
  await page.getByRole('heading', { name: 'Configuración de la carrera', exact: true }).waitFor();
  const registration = page.getByRole('link', { name: 'Gestionar inscripción en línea y relevos', exact: true });
  if (!(await registration.isVisible())) await billingSettings.click();
  await registration.click();
  await page.waitForURL(appOrigin + eventPath + '&inscripcion=1');
  await page.getByRole('heading', { name: 'Página de inscripción', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Modalidad de inscripción en línea', exact: true }).waitFor();

  const originalViewport = page.viewportSize();
  try {
    await page.setViewportSize({ width: 375, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    await page.getByRole('button', { name: 'Volver a la carrera', exact: true }).click();
    await page.getByRole('heading', { name: 'Resumen de la carrera', exact: true }).waitFor();
    await page.getByRole('link', { name: 'Consultar folios', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Folio o participante', exact: true }).waitFor();
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
}
