import assert from 'node:assert/strict';
import { parse } from 'node-html-parser';

export async function verifyDiscoveryBrowser({ page, appOrigin }) {
  const paths = ['/inicio', '/carreras', '/eventos', '/clubs', '/nosotros', '/cronicas/5k-10a-contas'];
  for (const path of paths) {
    const response = await fetch(appOrigin + path, { headers: { 'User-Agent': 'Googlebot' } });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/, path);
    const html = parse(await response.text());
    assert.equal(html.querySelectorAll('h1').length, 1, path);
    assert.equal(html.querySelector('link[rel=canonical]')?.getAttribute('href'), 'https://actv.mx' + path);
    assert(html.querySelector('meta[name=description]')?.getAttribute('content'), path);
    if (path === '/inicio') {
      assert.equal(JSON.parse(html.querySelector('script[type="application/ld+json"]').rawText)['@type'], 'Organization');
      assert(html.querySelector('a[href="/nosotros#cotizar"]'));
      assert(html.querySelector('a[href="/privacidad"]'));
    }
  }

  const root = await fetch(appOrigin, { redirect: 'manual' });
  assert.match(root.headers.get('location') ?? '', /\/inicio$/);
  assert.match(root.headers.get('x-robots-tag') ?? '', /noindex/);
  const llms = await fetch(appOrigin + '/llms.txt');
  assert.equal(llms.status, 404);
  const robots = await fetch(appOrigin + '/robots.txt');
  assert.equal(robots.status, 200);
  assert.doesNotMatch(await robots.text(), /Sitemap:/i);
  const sitemap = await fetch(appOrigin + '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.doesNotMatch(await sitemap.text(), /<loc>/);
  for (const path of ['/pdv', '/organizadores', '/mi-actv', '/recuperar', '/registro/estado', '/privacidad']) {
    const response = await fetch(appOrigin + path);
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/, path);
    if (path === '/pdv') assert.equal(parse(await response.text()).querySelectorAll('h1').length, 1, path);
  }
  const stations = ['/pdv/carreras', '/pdv/folios', '/pdv/caja', '/pdv/kits', '/pdv/finanzas',
    '/pdv/reportes', '/pdv/atletas', '/pdv/calendario', '/pdv/cotizaciones', '/pdv/ajustes',
    '/pdv/alta', '/pdv/clubes', '/pdv/usuarios', '/pdv/evidencias', '/pdv/privacidad', '/pdv/nueva-carrera',
    '/operaciones', '/pagos'];
  for (const path of stations) {
    const response = await fetch(appOrigin + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/, path);
    assert.match(response.headers.get('referrer-policy') ?? '', /no-referrer/, path);
    await response.body.cancel();
  }
  const orderRecovery = await fetch(appOrigin + '/carreras/synthetic-unknown?pago=retomar');
  assert.match(orderRecovery.headers.get('x-robots-tag') ?? '', /noindex/);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/inicio', '/carreras', '/pdv']) {
      const response = await page.goto(appOrigin + path, { waitUntil: 'networkidle' });
      assert(response?.ok(), path);
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      assert.equal(await page.locator('h1').count(), 1, path);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path);
    }
  }
  return { publicServerHtml: paths.length, nonIndexablePrivateRoutes: 6, staffStationRoutes: stations.length, widths: [1440, 390], robots: true, emptySitemap: true };
}
