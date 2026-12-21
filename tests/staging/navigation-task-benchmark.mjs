// Local production-mode timing for the task and recovery routes. No stored
// browser profile, actual participant data, or external network access.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = 'http://127.0.0.1:18766';
const api = 'http://127.0.0.1:18767';
const order = '7870ccd4-f4c0-4719-9cdd-d7b49b85a593';
const token = '0802d7f3-13ab-4cc6-80e5-b170a7380a77';
const routes = [
  { route: '/carreras/synthetic-navigation-race', ready: page => page.getByRole('button', { name: 'Empezar inscripción' }) },
  { route: '/carreras/carrera-5k-rigo-tovar', ready: page => page.getByText('Ficha del archivo de carreras ACTV', { exact: true }) },
  { route: '/registro/estado', ready: page => page.getByRole('heading', { name: 'Recupera tu inscripción' }) },
  { route: `/registro/estado?orden=${order}#token=${token}`, label: '/registro/estado (pedido)', ready: page => page.getByText('LOCAL-001', { exact: true }).first() },
  { route: '/recuperar', ready: page => page.getByRole('link', { name: 'Volver al acceso' }) },
  { route: '/recuperar?volver=%2Forganizadores', ready: page => page.getByRole('link', { name: 'Volver al acceso' }) },
  { route: '/privacidad', ready: page => page.getByRole('heading', { name: 'Aviso pendiente de publicación' }) },
  { route: '/logros/0123456789abcdef0123456789abcdef', ready: page => page.getByRole('heading', { name: /Estuve en.*Carrera local de prueba/ }) },
];
const sizes = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];
const results = [];
const navigations = [];
const calendarReadiness = [];
const browser = await chromium.launch({ headless: true });

async function isolated(viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return [origin, api].includes(url.origin) || ['data:', 'blob:'].includes(url.protocol)
      ? route.continue() : route.abort('blockedbyclient');
  });
  return context;
}

async function clientNavigation(viewport, from, link, destination) {
  const context = await isolated(viewport);
  try {
    const page = await context.newPage();
    await page.goto(origin + from);
    const control = link(page);
    await control.waitFor();
    await page.evaluate(() => { window.__actvNavigationBenchmark = 'original'; });
    const start = performance.now();
    await control.click();
    await destination(page).waitFor();
    navigations.push({ viewport: viewport.width, from, to: new URL(page.url()).pathname,
      usefulMs: Math.round(performance.now() - start),
      sameDocument: await page.evaluate(() => window.__actvNavigationBenchmark === 'original') });
  } finally { await context.close(); }
}

async function calendarBenchmark(viewport, client) {
  const context = await isolated(viewport);
  try {
    const page = await context.newPage();
    let start;
    if (client) {
      await page.goto(origin + '/inicio');
      const nav = page.getByRole('navigation', { name: 'Navegación principal', exact: true });
      let calendar = nav.getByRole('link', { name: 'Calendario', exact: true });
      if (!await calendar.isVisible()) {
        await page.locator('summary').filter({ hasText: 'Menú' }).first().click();
        calendar = page.getByRole('navigation', { name: 'Navegación principal móvil' }).getByRole('link', { name: 'Calendario', exact: true });
      }
      await page.evaluate(() => { window.__actvNavigationBenchmark = 'original'; });
      start = performance.now();
      await calendar.click();
    } else {
      start = performance.now();
      await page.goto(origin + '/carreras', { waitUntil: 'commit' });
    }
    const filter = page.getByLabel('Buscar en todo el calendario');
    const buy = page.getByRole('link', { name: 'Comprar folio para Carrera local de prueba' });
    await filter.waitFor({ state: 'attached' });
    assert(await filter.isEnabled());
    const filterMs = Math.round(performance.now() - start);
    const buyPresentAtFilter = await buy.isVisible();
    if (buyPresentAtFilter) console.error(`Filter and verified purchase arrived together at ${filterMs} ms (${viewport.width}, client=${client})`);
    await buy.waitFor();
    const purchaseMs = Math.round(performance.now() - start);
    await page.getByRole('link', { name: 'Comprar folio para Carrera comunitaria local' }).waitFor();
    const sameDocument = !client || await page.evaluate(() => window.__actvNavigationBenchmark === 'original');
    assert(sameDocument);
    await page.evaluate(() => { window.__actvNavigationBenchmark = 'search'; });
    await filter.fill('Carrera local de prueba');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await page.getByText('Resultados para «Carrera local de prueba»').waitFor();
    await buy.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('q'), 'Carrera local de prueba');
    assert.equal(new URL(page.url()).hash, '#calendar-filters');
    const searchSameDocument = await page.evaluate(() => window.__actvNavigationBenchmark === 'search');
    assert(searchSameDocument);
    calendarReadiness.push({ viewport: viewport.width, client, filterMs, purchaseMs, gapMs: purchaseMs - filterMs,
      buyPresentAtFilter, sameDocument, searchSameDocument });
  } finally { await context.close(); }
}

try {
  for (const viewport of sizes) {
    for (const entry of routes) {
      const context = await isolated(viewport);
      try {
        const page = await context.newPage();
        const start = performance.now();
        const response = await page.goto(origin + entry.route, { waitUntil: 'commit' });
        assert(response?.ok(), entry.label ?? entry.route);
        const responseMs = Math.round(performance.now() - start);
        const heading = page.getByRole('heading', { level: 1 }).first();
        await heading.waitFor({ timeout: 15000 });
        const headingMs = Math.round(performance.now() - start);
        await entry.ready(page).waitFor({ timeout: 15000 });
        const usefulMs = Math.round(performance.now() - start);
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        results.push({ viewport: viewport.width, route: entry.label ?? entry.route, responseMs, headingMs, usefulMs, overflow: width > viewport.width });
      } finally { await context.close(); }
    }
    await clientNavigation(viewport, '/carreras', page => page.getByRole('link', { name: 'Comprar folio para Carrera local de prueba' }),
      page => page.getByRole('button', { name: 'Empezar inscripción' }));
    await clientNavigation(viewport, '/recuperar', page => page.getByRole('link', { name: 'Volver al acceso' }),
      page => page.getByRole('button', { name: 'Enviar enlace de acceso' }));
    await clientNavigation(viewport, '/logros/0123456789abcdef0123456789abcdef', page => page.getByRole('link', { name: 'Ir a mi pasaporte' }),
      page => page.getByRole('heading', { name: 'Mi ACTV', exact: true }));
    await calendarBenchmark(viewport, false);
    await calendarBenchmark(viewport, true);
  }
  const retainedRedirects = [];
  for (const route of ['/tienda', '/tienda/cuenta', '/tienda/confirmacion', '/carrito', '/producto/synthetic', '/finalizar-compra']) {
    const response = await fetch(origin + route, { redirect: 'manual' });
    const destination = new URL(response.headers.get('location'), origin);
    assert((['/carrito','/finalizar-compra'].includes(route) ? [302] : [307, 308]).includes(response.status), route);
    assert.equal(destination.origin, 'https://example.invalid');
    retainedRedirects.push({ route, status: response.status, destination: destination.pathname });
  }
  const checkout = await fetch(origin + '/finalizar-compra/order-pay/101?key=synthetic&pay_for_order=true&note=drop', { redirect: 'manual' });
  assert.equal(checkout.status, 302);
  const destination = new URL(checkout.headers.get('location'));
  assert.equal(destination.href, 'https://example.invalid/finalizar-compra/order-pay/101/?key=synthetic&pay_for_order=true');
  assert.equal(checkout.headers.get('cache-control'), 'private, no-store');
  assert.equal(checkout.headers.get('referrer-policy'), 'no-referrer');
  console.log(JSON.stringify({ fixtureDelayMs: 350, results, navigations, calendarReadiness, retainedRedirects }, null, 2));
} finally { await browser.close(); }
