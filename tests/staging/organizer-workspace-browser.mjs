import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/** Exercise the organizer's real, read-only navigation with the authenticated
 * disposable organizer and event already prepared by operations-browser. */
export async function verifyOrganizerWorkspaceBrowser({ page, appOrigin, race, raceName }) {
  const eventPath = '/organizadores?evento=' + encodeURIComponent(race);
  const settingsPath = '/pdv/ajustes?evento=' + encodeURIComponent(race);

  await page.goto(appOrigin + '/organizadores');
  const raceLink = page.getByRole('link', { name: raceName, exact: true });
  await raceLink.waitFor();
  const team = await raceLink.getAttribute('aria-describedby');
  assert.equal(team,'race-team-' + race);
  assert((await raceLink.locator('small').innerText()).replace('·','').trim().length > 0, 'Each race names its own organizer');
  assert.equal(await raceLink.getAttribute('href'), eventPath);
  const providerEndpoint = '**/rest/v1/rpc/actv_organizer_payment_status';
  const detailEndpoint = '**/rest/v1/rpc/actv_organizer_event_detail';
  const rpcFailure = (status,code) => route => route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':appOrigin},json:{code,message:'Synthetic organizer read failure'}});
  await page.route(providerEndpoint, rpcFailure(503,'XX000'), {times:1});
  await raceLink.click();
  await page.waitForURL(appOrigin + eventPath);
  await page.getByRole('heading', { name: 'Resumen de la carrera', exact: true }).waitFor();

  const tabs = page.getByRole('tablist', { name: 'Secciones de la carrera', exact: true });
  const views = [
    { title: 'Resumen', hash: '#resumen', heading: 'Resumen de la carrera', id: 'summary' },
    { title: /^Datos para participantes/, hash: '#datos', heading: 'Datos para participantes', id: 'details' },
    { title: /^Inscripción en línea/, hash: '#inscripcion', heading: 'Página de inscripción', id: 'publish' },
    { title: /^Cobros/, hash: '#cobros', heading: 'Proveedor de pago de esta carrera', id: 'stripe' },
  ];
  function tabFor(view) {
    return tabs.getByRole('tab', { name: view.title });
  }
  async function inspect(view, path = eventPath + view.hash) {
    await page.waitForURL(appOrigin + path);
    const tab = tabFor(view);
    const panel = page.getByRole('tabpanel');
    await panel.getByRole('heading', { name: view.heading, exact: true }).waitFor();
    assert.equal(await panel.count(), 1);
    assert.equal(await tab.getAttribute('aria-selected'), 'true');
    assert.equal(await tab.getAttribute('aria-controls'), await panel.getAttribute('id'));
    assert.equal(await panel.getAttribute('aria-labelledby'), 'organizer-tab-' + view.id);
    assert.equal(await tabs.getByRole('tab', { selected: true }).count(), 1);
    assert.equal(await page.locator('[data-console-heading] h1').innerText(), raceName);
  }

  await inspect(views[0], eventPath);
  await tabFor(views[1]).click();
  await inspect(views[1]);
  await page.getByRole('button', {name:/^(Editar|Agregar) datos$/}).click();
  const venue = page.getByLabel('Lugar de salida', {exact:true});
  const draftVenue = 'Synthetic retained organizer venue';
  await venue.fill(draftVenue);
  await tabFor(views[3]).click();
  const retryProvider = page.getByRole('button',{name:'Reintentar consulta',exact:true});
  await retryProvider.waitFor();
  await page.route(detailEndpoint,rpcFailure(503,'XX000'),{times:1});
  await retryProvider.click();
  await page.getByText('No se pudo cargar esta carrera.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Reintentar',exact:true}).click();
  await page.getByRole('heading',{name:'Proveedor de pago de esta carrera',exact:true}).waitFor();
  await tabFor(views[1]).click();
  await venue.waitFor();
  assert.equal(await venue.inputValue(),draftVenue);
  await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  await tabFor(views[0]).click();
  await inspect(views[0]);
  const sharedHeader = await page.locator('[data-console-heading]').elementHandle();
  for (const view of views.slice(1)) {
    await tabFor(view).click();
    await inspect(view);
    assert(await sharedHeader.evaluate(header => header === document.querySelector('[data-console-heading]')));
  }
  await page.goBack();
  await inspect(views[2]);
  await page.goForward();
  await inspect(views[3]);
  await tabFor(views[3]).press('Home');
  await inspect(views[0]);
  await tabFor(views[0]).press('ArrowDown');
  await inspect(views[1]);
  await sharedHeader.dispose();
  await page.reload();
  await inspect(views[1]);
  await tabFor(views[0]).click();
  await inspect(views[0]);

  await page.goto(appOrigin + eventPath + '&seccion=datos');
  await inspect(views[1], eventPath + '&seccion=datos');
  await tabFor(views[0]).click();
  await inspect(views[0], eventPath + '&seccion=datos#resumen');

  const folios = page.getByRole('link', { name: 'Consultar folios', exact: true });
  const settings = page.getByRole('link', { name: 'Configurar carrera', exact: true });
  assert.equal(await folios.getAttribute('href'), '/pdv/folios?evento=' + encodeURIComponent(race));
  assert.equal(await settings.getAttribute('href'), settingsPath);
  await settings.click();
  await page.waitForURL(appOrigin + settingsPath);
  await page.getByRole('heading', { name: 'Configuración de la carrera', exact: true }).waitFor();

  const billingSettings = page.locator('summary').filter({ hasText: 'Entorno de cobro y publicación' });
  const billing = page.getByRole('link', { name: 'Conexión y estado de cobros', exact: true });
  if (!(await billing.isVisible())) await billingSettings.click();
  await billing.click();
  await page.waitForURL(appOrigin + eventPath + '&reanudar=1');
  await inspect(views[3], eventPath + '&reanudar=1');
  await page.getByRole('heading', { name: 'Proveedor de pago de esta carrera', exact: true }).waitFor();
  const stripeChoice = page.getByRole('radio', { name: 'Stripe', exact: true });
  // This race already has paid registrations from the preceding cashier workflow.
  await page.getByText('El proveedor está bloqueado porque hay pagos registrados o pedidos en curso.', { exact:true }).waitFor();
  assert.equal(await stripeChoice.isDisabled(),true);
  assert.equal(await page.getByRole('radio', { name:'Mercado Pago de prueba', exact:true }).isDisabled(),true);
  await page.getByRole('heading', { name: 'Cobros con Stripe', exact: true }).waitFor();
  assert.equal(await stripeChoice.isChecked(), true);
  assert.equal(await page.getByRole('radio', { name: 'Stripe', exact: true }).count(), 1);
  assert.equal(await page.getByRole('radio', { name: 'Mercado Pago de prueba', exact: true }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Guardar proveedor', exact: true }).count(), 0);
  await tabFor(views[0]).click();
  await inspect(views[0], eventPath + '&reanudar=1#resumen');
  await page.reload();
  await inspect(views[0], eventPath + '&reanudar=1#resumen');

  await page.goto(appOrigin + settingsPath);
  await page.getByRole('heading', { name: 'Configuración de la carrera', exact: true }).waitFor();
  const registration = page.getByRole('link', { name: 'Gestionar inscripción en línea y relevos', exact: true });
  if (!(await registration.isVisible())) await billingSettings.click();
  await registration.click();
  await page.waitForURL(appOrigin + eventPath + '&inscripcion=1');
  await inspect(views[2], eventPath + '&inscripcion=1');
  await page.getByRole('heading', { name: 'Página de inscripción', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'Modalidad de inscripción en línea', exact: true }).waitFor();

  const originalViewport = page.viewportSize();
  try {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.locator('[role="tablist"][aria-label="Secciones de la carrera"][aria-orientation="horizontal"]').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.equal(await tabs.getByRole('tab').count(), 4);
    const compactLabels = ['Resumen','Datos','Inscripción','Cobros'];
    for (const [index, view] of views.entries()) {
      const tab = tabFor(view);
      const visibleLabel = (await tab.locator('[data-console-mobile-label]').textContent()).trim();
      assert.equal(visibleLabel,compactLabels[index]);
      assert((await tab.getAttribute('aria-label')).split(' · ').includes(visibleLabel));
    }
    await tabFor(views[2]).press('ArrowRight');
    await inspect(views[3], eventPath + '&inscripcion=1#cobros');
    await tabFor(views[3]).press('ArrowLeft');
    await inspect(views[2], eventPath + '&inscripcion=1#inscripcion');
    await page.setViewportSize({ width: 375, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    await page.getByRole('button', { name: 'Volver a la carrera', exact: true }).click();
    await inspect(views[0], eventPath + '&inscripcion=1#resumen');
    await page.getByRole('link', { name: 'Consultar folios', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Folio o participante', exact: true }).waitFor();
  } finally {
    if (originalViewport) await page.setViewportSize(originalViewport);
  }
}

/** Commit the actual owned-local RPC, hide its response, then exercise a retry
 * with changed form values and a reload. The original race stays intact. */
export async function verifyOrganizerDraftRecovery({ page, appOrigin, apiUrl, db, userId }) {
  assert.equal(new URL(apiUrl).hostname, '127.0.0.1');
  assert.equal(new URL(appOrigin).hostname, '127.0.0.1');
  const suffix = randomUUID().slice(0, 8);
  const raceName = 'Synthetic recovered draft ' + suffix;
  const pendingKey = 'actv-organizer-draft:' + userId;
  const attempts = [];
  const endpoint = new URL('/rest/v1/rpc/actv_create_race_draft_once', apiUrl).href;
  const intercept = async route => {
    const body = route.request().postDataJSON();
    assert.match(body.p_values.organizer_id, /^[0-9a-f-]{36}$/);
    const response = await route.fetch();
    assert(response.ok(), 'Owned organizer draft RPC must commit before simulating acknowledgment loss');
    const result = await response.json();
    attempts.push({ id: body.p_event_id, capacity: body.p_values.capacity, created: result.created });
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"Synthetic lost draft acknowledgment"}' });
  };
  await page.goto(appOrigin + '/organizadores');
  await page.getByRole('button', { name: 'Nueva carrera', exact: true }).click();
  const form = page.locator('#nueva-carrera');
  const owner = form.getByRole('combobox', { name: /Organizador responsable/ });
  await owner.locator('option').nth(1).waitFor({ state: 'attached' });
  assert.match(await owner.inputValue(), /^[0-9a-f-]{36}$/, 'The sole race owner must be visible and selected');
  await form.getByLabel('Nombre de la carrera', { exact: true }).fill(raceName);
  const date = form.getByLabel('Fecha del evento', { exact: true });
  const earliest = new Date((await date.getAttribute('min')) + 'T00:00:00Z');
  earliest.setUTCDate(earliest.getUTCDate() + 3);
  await date.fill(earliest.toISOString().slice(0, 10));
  await form.getByLabel('Distancia (opcional)', { exact: true }).fill('5 km');
  await form.getByLabel('Precio por folio (MXN)', { exact: true }).fill('350');
  const capacity = form.getByLabel('Cupo de personas', { exact: true });
  await capacity.fill('20');
  await form.getByRole('radio', { name: 'Pruebas', exact: true }).check();
  await page.route(endpoint, intercept);
  try {
    await form.getByRole('button', { name: 'Crear borrador', exact: true }).click();
    await page.getByText('No pudimos confirmar el borrador.', { exact: false }).waitFor();
    assert.equal(attempts.length, 1);
    const id = attempts[0].id;
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pendingKey), id);
    await capacity.fill('40');
    await form.getByRole('button', { name: 'Confirmar borrador', exact: true }).click();
    await page.getByText('No pudimos confirmar el borrador.', { exact: false }).waitFor();
    assert.deepEqual(attempts, [ { id, capacity: 20, created: true }, { id, capacity: 40, created: false } ]);
    const stored = await db.query('select nombre_carrera, cupo_maximo from public.eventos where id=$1', [id]);
    assert.equal(stored.rowCount, 1);
    assert.equal(stored.rows[0].nombre_carrera, raceName);
    assert.equal(Number(stored.rows[0].cupo_maximo), 20);
    // Reload should read the existing draft, without another creation attempt.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText(`El borrador de ${raceName} ya se guardó.`, { exact: true }).waitFor();
    await page.getByText('Se conservó la versión anterior. Revisa sus datos antes de publicar.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Abrir carrera', exact: true }).click();
    await page.waitForURL(appOrigin + '/organizadores?evento=' + encodeURIComponent(id));
    await page.getByRole('heading', { name: 'Resumen de la carrera', exact: true }).waitFor();
    assert.equal(await page.evaluate(key => sessionStorage.getItem(key), pendingKey), null);
    assert.equal(attempts.length, 2);
    await page.goto(appOrigin + '/organizadores?evento=' + id + '&reanudar=1');
    const stripe = page.getByRole('radio', { name:'Stripe',exact:true });
    await stripe.check();
    await page.getByRole('button', { name:'Revisar cambio',exact:true }).click();
    await page.getByRole('heading', { name:'Cobros con Stripe',exact:true }).waitFor();
    await page.getByRole('radio', { name:'Mercado Pago de prueba',exact:true }).check();
    await page.getByRole('button', { name:'Revisar cambio',exact:true }).click();
    await page.getByRole('heading', { name:'Cobros con Mercado Pago de prueba',exact:true }).waitFor();
    const routing=await db.query('select online_provider,online_enabled,mercadopago_enabled from actv_payments.events where event_id=$1',[id]);
    assert.deepEqual(routing.rows,[{online_provider:'mercadopago',online_enabled:false,mercadopago_enabled:false}]);
    return { sameIdentity: true, existingDraftPreserved: true, reloadRecovered: true, providerSelection:true };
  } finally {
    await page.unroute(endpoint, intercept);
  }
}
