import assert from 'node:assert/strict';

/** Hold the real local Flight response to test the visible pending behavior
 * without inventing a network performance measurement. */
export async function verifyRouteProgress({ page, appOrigin }) {
  assert.equal(new URL(appOrigin).hostname, '127.0.0.1');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(appOrigin + '/mi-actv');
  const current = page.getByRole('heading', { name: 'Mi ACTV', exact: true });
  await current.waitFor();
  const calendar = page.getByRole('navigation', { name: 'Navegación principal', exact: true })
    .getByRole('link', { name: 'Calendario', exact: true });
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  const match = url => url.origin === appOrigin && url.pathname === '/carreras';
  const handler = async route => {
    requested.resolve(route.request().isNavigationRequest());
    await release.promise;
    await route.continue();
  };
  await page.evaluate(() => { window.__actvNavigationDocument = 'original'; });
  await page.route(match, handler);
  let timeout;
  try {
    const click = calendar.click();
    const hardNavigation = await Promise.race([requested.promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(Error('No local calendar route request')), 15000);
    })]);
    assert.equal(hardNavigation, false, 'ACTV route link must preserve the current browser document');
    await page.locator('.actv-navigation-progress[data-pending]').waitFor({ state: 'visible' });
    assert(await current.isVisible(), 'Old content remains visible while the destination is pending');
    release.resolve();
    await click;
    await page.getByRole('heading', { name: 'Calendario de carreras', exact: true }).waitFor({ timeout: 45000 });
    await page.locator('.actv-navigation-progress[data-pending]').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => window.__actvNavigationDocument), 'original');
    return { previousPagePreserved: true, pendingFeedback: true, sameDocument: true, completed: true };
  } finally {
    clearTimeout(timeout);
    release.resolve();
    await page.unroute(match, handler);
  }
}
