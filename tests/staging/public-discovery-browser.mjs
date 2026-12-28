import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { parse } from 'node-html-parser';

export async function verifyRaceEditionBrowser({ page, appOrigin, db }) {
  const prior = randomUUID();
  const next = randomUUID();
  const name = 'Circuito de prueba por edición';
  const urlFor = id => appOrigin + '/carreras/edicion/comunidad-' + id;
  await db.query(`insert into public.actv_community_events(id,name,event_date,published,status,venue) values
    ($1,$3,'2026-02-01',true,'scheduled','Salida Parque Norte'),($2,$3,'2027-02-07',true,'postponed','Salida Parque Sur')`, [prior,next,name]);
  try {
    await page.goto(appOrigin + '/carreras?q=' + encodeURIComponent(name));
    for (const [id, year, venue] of [[prior, '2026', 'Salida Parque Norte'], [next, '2027','Salida Parque Sur']]) {
      await page.locator('a[href="/carreras/edicion/comunidad-' + id + '"]').click();
      await page.waitForURL(urlFor(id));
      await page.getByRole('heading', {name, exact:true}).waitFor();
      assert(await page.getByText('Edición ' + year, {exact:true}).isVisible());
      assert(await page.getByText(venue, {exact:true}).isVisible());
      assert.equal(await page.getByRole('link', {name:/Comprar folio/}).count(), 0);
      if (id === next) assert(await page.getByText('Aplazada', {exact:false}).first().isVisible());
      await page.goBack();
    }
    await db.query('update public.actv_community_events set published=false where id=$1', [next]);
    const withdrawn = await fetch(urlFor(next));
    assert.equal(withdrawn.status, 404);
    assert.match(withdrawn.headers.get('x-robots-tag') || '', /noindex/);

    const archive = '/carreras/edicion/archivo-2026-carrera-5k-bennigans';
    await page.setViewportSize({width:390,height:844});
    await page.goto(appOrigin + '/carreras?q=Bennigans&year=2026');
    await page.locator('a[href="' + archive + '"]').click();
    await page.waitForURL(appOrigin + archive);
    await page.getByRole('heading', {name:/Bennigans/}).waitFor();
    assert.match(await page.getByRole('link', {name:'Consultar resultados oficiales'}).getAttribute('href'), /EvId=389/);
    assert.equal(await page.getByRole('link',{name:'Ver fotos de esta edición'}).getAttribute('href'), '/cronicas/carrera-bennigans-5k/fotos');
    assert.equal(await page.getByRole('link', {name:/Comprar folio/}).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await mkdir('.verification', { recursive:true });
    await page.screenshot({path:'.verification/race-edition.png',fullPage:true,animations:'disabled'});
    return { sameNameEditions:2, withdrawnStatus:withdrawn.status, archiveResultsAndPhotos:true };
  } finally {
    await db.query('delete from public.actv_community_events where id=any($1::uuid[])', [[prior,next]]);
  }
}

export async function verifyDiscoveryBrowser({ page, appOrigin, db }) {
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
  const widths = [1440, 768, 390, 320];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/inicio', '/carreras', '/pdv']) {
      const response = await page.goto(appOrigin + path, { waitUntil: 'networkidle' });
      assert(response?.ok(), path);
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      assert.equal(await page.locator('h1').count(), 1, path);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path);
      if (path === '/inicio') {
        const runnerAction = page.getByRole('link', { name: 'Encontrar mi carrera' });
        const recoveryAction = page.getByRole('link', { name: 'Buscar mi folio' });
        for (const action of [runnerAction, recoveryAction]) {
          assert(await action.isVisible());
          assert((await action.boundingBox()).height >= 44, 'Landing actions must be easy to tap');
        }
        assert.equal(await runnerAction.getAttribute('href'), '/carreras');
        assert.equal(await recoveryAction.getAttribute('href'), '/registro/estado');
        const services = page.getByRole('region', { name: '¿Estás organizando una carrera?' });
        await services.scrollIntoViewIfNeeded();
        assert.match(await services.locator('figcaption').innerText(), /CTS 5K Norteño Run/);
        const servicesPhoto = services.getByRole('img', { name: 'Participantes calentando juntos antes del CTS 5K Norteño Run' });
        await servicesPhoto.scrollIntoViewIfNeeded();
        await servicesPhoto.evaluate(image => image.decode());
        assert(await services.getByRole('link', { name: 'Servicios para eventos' }).isVisible());
        const products = services.locator('summary', { hasText: 'Productos y servicios' });
        if (width <= 760) {
          assert(await products.isVisible());
          assert.equal(await products.evaluate(el => el.parentElement.open), false);
          await products.click();
          assert.equal(await products.evaluate(el => el.parentElement.open), true);
          assert(await services.getByText('Arco Inflable Meta', { exact: true }).filter({ visible: true }).isVisible());
        } else {
          assert.equal(await products.isVisible(), false);
          assert(await services.getByRole('list', { name: 'Productos y servicios de ACTV' }).isVisible());
        }
        const signup = page.getByRole('region', { name: 'Recibe novedades de ACTV por WhatsApp' });
        const signupDisclosure = signup.locator('summary');
        assert.equal(await signupDisclosure.evaluate(el => el.parentElement.open), false);
        await signupDisclosure.click();
        assert(await signup.getByLabel('Correo electrónico').isVisible());
        assert(await signup.getByRole('link', { name: 'Aviso de privacidad y derechos ARCO' }).isVisible());
      }
    }
  }
  const editions = await verifyRaceEditionBrowser({page, appOrigin, db});
  return { editions, publicServerHtml: paths.length, nonIndexablePrivateRoutes: 6, staffStationRoutes: stations.length, widths, robots: true, emptySitemap: true };
}
