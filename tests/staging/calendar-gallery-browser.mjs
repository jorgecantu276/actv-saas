// Production-mode browser regression; run navigation-performance-fixture.mjs --stagger first.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { storyHref } from '../../features/race-discovery/legacy-story-paths.mjs';

const origin = 'http://127.0.0.1:18766';
const api = 'http://127.0.0.1:18767';
const syntheticImage = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#234"/></svg>';
const gallery = '/cronicas/5k-10a-contas/fotos';
const browser = await chromium.launch({ headless: true });
const results = [];

async function contextFor(viewport, reducedMotion) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion,
    isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && url.pathname === '/_next/image') {
      const original = url.searchParams.get('url') ?? '';
      if (original.includes('/wp-content/uploads/')) {
        // Mixed archive availability: broken first thumbnail, surviving original;
        // second photo unavailable; all other thumbnails decode independently.
        const broken = /ACTV_02(?:\/|\.jpg)/.test(original) || /\/cache\/.*\/ACTV_01\//.test(original);
        await route.fulfill(broken ? { status: 404 } : { status: 200, contentType: 'image/svg+xml', body: syntheticImage });
        return;
      }
    }
    if ([origin, api].includes(url.origin) || ['data:', 'blob:'].includes(url.protocol)) await route.continue();
    else await route.abort('blockedbyclient');
  });
  return context;
}

async function assertNoOverflow(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function calendarTest(viewport, fromHome = false) {
  const context = await contextFor(viewport, 'no-preference');
  try {
    const page = await context.newPage();
    let start;
    if (fromHome) {
      await page.goto(origin + '/inicio');
      let link = page.getByRole('navigation', { name: 'Navegación principal', exact: true }).getByRole('link', { name: 'Calendario', exact: true });
      if (!await link.isVisible()) {
        await page.locator('header details summary:visible').first().click();
        link = page.getByRole('navigation', { name: 'Navegación principal móvil' }).getByRole('link', { name: 'Calendario', exact: true });
      }
      await page.evaluate(() => { window.__actvCalendarDocument = true; });
      start = performance.now();
      await link.click();
    } else {
      start = performance.now();
      await page.goto(origin + '/carreras', { waitUntil: 'commit' });
    }
    const standalone = page.getByRole('heading', { name: 'Carrera local de prueba', exact: true });
    const community = page.getByRole('heading', { name: 'Carrera comunitaria local', exact: true });
    const fast = page.getByRole('link', { name: 'Comprar folio para Carrera local de prueba' });
    const slow = page.getByRole('link', { name: 'Comprar folio para Carrera comunitaria local' });
    const flyer = page.getByRole('link', { name: 'Ver flyer de Carrera comunitaria local' });
    await Promise.all([standalone.waitFor(), community.waitFor(), page.getByLabel('Buscar en todo el calendario').waitFor()]);
    const datesMs = Math.round(performance.now() - start);
    const communityNode = await community.elementHandle();
    assert(!await slow.isVisible());
    await fast.waitFor();
    const standaloneMs = Math.round(performance.now() - start);
    assert(!await slow.isVisible(), 'A slow linked race must not block an independent verified race');
    await slow.waitFor();
    const linkedMs = Math.round(performance.now() - start);
    assert(!await flyer.isVisible(), 'Flyer signing must not block the purchase link');
    await flyer.waitFor();
    const flyerMs = Math.round(performance.now() - start);
    assert(await communityNode.evaluate(node => node.isConnected), 'The calendar date row must remain mounted');
    assert(!fromHome || await page.evaluate(() => window.__actvCalendarDocument));
    await assertNoOverflow(page);
    await page.evaluate(() => { window.__actvCalendarDocument = true; });
    await page.getByLabel('Buscar en todo el calendario').fill('Carrera local de prueba');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await page.getByText('Resultados para «Carrera local de prueba»').waitFor();
    await fast.waitFor();
    assert(!await community.isVisible());
    const filters = page.getByRole('button', { name: /^Filtros/ });
    if (await filters.isVisible() && await filters.getAttribute('aria-expanded') === 'false') await filters.click();
    await page.getByRole('link', { name: 'Con inscripción abierta' }).click();
    await page.getByRole('heading', { name: '1 evento con inscripción abierta', exact: true }).waitFor();
    await fast.waitFor();
    assert.equal(await page.getByText('Sin inscripciones abiertas').count(), 0);
    if (await filters.isVisible() && await filters.getAttribute('aria-expanded') === 'false') await filters.click();
    await page.getByLabel('Distancia', { exact: true }).selectOption('10K');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await page.getByRole('heading', { name: 'Sin inscripciones abiertas' }).waitFor();
    assert.equal(await page.getByText(/Aún no hay carreras publicadas/).count(), 0);
    await page.getByRole('link', { name: 'Quitar filtros' }).click();
    await fast.waitFor();
    await community.waitFor();
    assert(await page.evaluate(() => window.__actvCalendarDocument));
    await assertNoOverflow(page);
    return { fromHome, datesMs, standaloneMs, linkedMs, flyerMs, sameDocumentSearch: true, stableDateRow: true };
  } finally { await context.close(); }
}

async function galleryTest(viewport, reducedMotion) {
  const context = await contextFor(viewport, reducedMotion);
  try {
    const page = await context.newPage();
    const start = performance.now();
    await page.goto(origin + gallery, { waitUntil: 'commit' });
    const heading = page.getByRole('heading', { name: 'Fotos de la carrera' });
    await heading.waitFor();
    const headingMs = Math.round(performance.now() - start);
    const headingNode = await heading.elementHandle();
    const first = page.getByRole('link', { name: 'Ampliar foto 1', exact: true });
    const second = page.getByRole('link', { name: 'Ampliar foto 2', exact: true });
    const third = page.getByRole('link', { name: 'Ampliar foto 3', exact: true });
    await first.waitFor();
    const indexMs = Math.round(performance.now() - start);
    assert.equal(await page.getByRole('link', { name: /^Ampliar foto / }).count(), 24);
    await first.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const image = document.querySelector('a[aria-label="Ampliar foto 1"] img');
      return image?.naturalWidth > 0 && decodeURIComponent(image.currentSrc).includes('/2026/05/ACTV_01.jpg');
    });
    await second.getByText('Foto no disponible', { exact: false }).waitFor();
    await third.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('a[aria-label="Ampliar foto 3"] img')?.naturalWidth > 0);
    assert(await headingNode.evaluate(node => node.isConnected));
    await assertNoOverflow(page);
    await page.evaluate(() => { window.__actvGalleryDocument = true; });
    const next = page.getByRole('link', { name: 'Siguiente', exact: true }).first();
    const pageStart = performance.now();
    await next.click();
    await page.getByRole('link', { name: 'Ampliar foto 25', exact: true }).waitFor();
    const paginationMs = Math.round(performance.now() - pageStart);
    assert(await page.evaluate(() => window.__actvGalleryDocument));
    assert.equal(new URL(page.url()).searchParams.get('pagina'), '2');
    assert.equal(await page.getByRole('link', { name: /^Ampliar foto / }).count(), 24);
    await assertNoOverflow(page);
    return { headingMs, indexMs, paginationMs, independentFailure: true, thumbnailFallback: true, sameDocumentPagination: true, reducedMotion };
  } finally { await context.close(); }
}

async function galleryArchiveSweep(viewport) {
  const archive = JSON.parse(await readFile(new URL('../../features/race-discovery/legacy-editorial-snapshot.json', import.meta.url), 'utf8'));
  const context = await contextFor(viewport, 'reduce');
  const results = [];
  try {
    const page = await context.newPage();
    for (const [path, article] of Object.entries(archive.entries)) {
      if (!article.galleries?.length) continue;
      for (const [index, published] of article.galleries.entries()) {
        const pages = Math.ceil(published.photos.length / 24);
        const route = storyHref(path) + `/fotos?galeria=${index + 1}&pagina=${pages}`;
        const start = performance.now();
        await page.goto(origin + route, { waitUntil: 'commit' });
        await page.getByRole('heading', { name: 'Fotos de la carrera' }).waitFor();
        const links = page.locator('#fotos figure > a[aria-label^="Ampliar"]');
        await links.first().waitFor();
        const expected = published.photos.slice((pages - 1) * 24);
        assert.equal(await links.count(), expected.length);
        const actual = await links.evaluateAll(nodes => nodes.map(node => new URL(node.href).pathname));
        assert.deepEqual(actual, expected.map(photo => new URL(photo.href).pathname));
        await assertNoOverflow(page);
        results.push({ route, photos: published.photos.length, lastPagePhotos: expected.length, indexMs: Math.round(performance.now() - start) });
      }
    }
    return results;
  } finally { await context.close(); }
}

try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    results.push({ viewport: viewport.width, calendar: await calendarTest(viewport), clientCalendar: await calendarTest(viewport, true),
      gallery: await galleryTest(viewport, 'no-preference'), reducedMotionGallery: await galleryTest(viewport, 'reduce'),
      archiveGalleries: await galleryArchiveSweep(viewport) });
  }
  console.log(JSON.stringify({ ordinaryDelayMs: 350, linkedDelayMs: 1800, flyerDelayMs: 2450, results }, null, 2));
} finally { await browser.close(); }
