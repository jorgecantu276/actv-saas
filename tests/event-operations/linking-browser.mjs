import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Runs only inside the owned browser harness and synthetic local API.
export async function verifyLinkingBrowser({ managerPage, browser, appOrigin, apiUrl, manager, recipient, db, rpc }) {
  assert(['127.0.0.1', 'localhost'].includes(new URL(apiUrl).hostname));
  let phase = 'fixture';
  const mark = name => { phase = name; console.info('ACTV linking browser phase: ' + name); };
  try {
  let assertions = 0;
  const check = condition => { assert(condition); assertions++; };
  const race = randomUUID(), athlete = randomUUID(), raceName = 'Synthetic linking browser ' + race.slice(0, 8);
  await db.query(`insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
    values($1,$2,(now() at time zone 'America/Matamoros')::date,'ACTV','5K',500,'Browser linking package',10,1)`, [race, raceName]);
  await db.query("insert into actv_payments.events(event_id,organizer_id) values($1,'00000000-0000-4000-8000-000000000ac7')", [race]);
  await db.query(`insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
    values($1,'Browser Linking','Participant','8685550100','8685550101','M')`, [athlete]);
  const order = await rpc(manager.client, 'actv_create_staff_order', { p_event_id: race, p_request_id: randomUUID(),
    p_channel: 'cash', p_items: [{ athlete_id: athlete, package: 1 }], p_relay: false });
  const shift = await rpc(manager.client, 'actv_open_shift', { p_opening: 50000 });
  await rpc(manager.client, 'actv_prepare_cash_tender', { p_order_id: order.order_id, p_shift_id: shift.id, p_received: 50000 });
  const issued = await rpc(manager.client, 'actv_confirm_cash', { p_order_id: order.order_id, p_shift_id: shift.id, p_received: 50000 });
  const registration = issued.registrations[0];
  mark('counter review respects event access and never assigns a runner');
  const reviewArgs = { p_receipt: order.order_id, p_folio: registration.folio_asignado };
  await rpc(recipient.client, 'actv_request_counter_review', { ...reviewArgs, p_receipt: randomUUID() });
  check((await rpc(manager.client, 'actv_counter_reviews', { p_event_id: race })).length === 0);
  await rpc(recipient.client, 'actv_request_counter_review', reviewArgs);
  await rpc(recipient.client, 'actv_request_counter_review', reviewArgs);
  check(Boolean((await recipient.client.rpc('actv_counter_reviews', { p_event_id: race })).error));
  const waiting = await rpc(manager.client, 'actv_counter_reviews', { p_event_id: race });
  check(waiting.length === 1 && waiting[0].registration_id === registration.id && waiting[0].email === recipient.email);
  check((await db.query('select count(*)::int n from actv_payments.runner_entries where registration_id=$1', [registration.id])).rows[0].n === 0);
  mark('staff invitation navigation');
  await managerPage.goto(appOrigin + '/operaciones', { waitUntil: 'domcontentloaded' });
  await managerPage.getByLabel('Buscar carrera', { exact: true }).fill(raceName);
  await managerPage.getByRole('listitem').filter({ hasText: raceName }).getByRole('button', { name: 'Folios', exact: true }).click();
  const row = managerPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Linking Participant' });
  await row.getByRole('button').click();
  await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Detalle', exact: true }).click();
  const folioDialog = managerPage.getByRole('dialog', { name: 'Folio ' + registration.folio_asignado, exact: true });
  await folioDialog.getByRole('button', { name: 'Vinculación', exact: true }).click();
  const linking = managerPage.getByRole('region', { name: 'Vinculación personal del participante', exact: true });
  await folioDialog.getByRole('button', {name:'Volver al folio',exact:true}).click();
  await managerPage.getByText('Solicitudes de caja · 1', {exact:true}).click();
  await managerPage.getByRole('button', {name:'Revisar folio ' + registration.folio_asignado + ' · ' + recipient.email,exact:true}).click();
  check(await linking.getByLabel('Correo confirmado del participante', { exact: true }).inputValue() === recipient.email);
  mark('staff invitation create and lost-response recovery');
  await linking.getByLabel('Correo confirmado del participante', { exact: true }).fill(recipient.email);
  await linking.getByLabel('Verificación', { exact: true }).selectOption('in_person');
  await linking.getByLabel('Motivo y referencia de verificación (sin documentos de identidad)', { exact: true }).fill('Synthetic browser direct identity attestation');
  await managerPage.route('**/rest/v1/rpc/actv_create_participant_invitation', async route => {
    const response = await route.fetch(); assert(response.ok());
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"Synthetic lost response after commit"}' });
  }, { times: 1 });
  await linking.getByRole('button', { name: 'Crear invitación privada', exact: true }).click();
  await linking.getByText('No pudimos crear la invitación. Revisa el correo, la verificación y el estado del folio. Puedes reintentar.', { exact: true }).waitFor();
  await linking.getByRole('button', { name: 'Crear invitación privada', exact: true }).click();
  const link = await linking.getByLabel('Enlace privado de invitación', { exact: true }).inputValue();
  check((await db.query('select count(*)::int n from actv_payments.participant_invitations where registration_id=$1', [registration.id])).rows[0].n === 1);
  check(new URL(link).pathname === '/mi-actv'); check(new URL(link).search === ''); check(/^#vincular=[a-f0-9]{64}$/.test(new URL(link).hash));
  const managerNavigations = [];
  let managerLoads = 0, managerRefreshMessages = 0;
  const navigation = frame => { if (frame === managerPage.mainFrame()) managerNavigations.push(new URL(frame.url()).pathname); };
  const loaded = () => { managerLoads++; };
  const consoleMessage = message => { if (/Fast Refresh|rebuilding|full reload/i.test(message.text())) managerRefreshMessages++; };
  managerPage.on('framenavigated', navigation);
  managerPage.on('load', loaded);
  managerPage.on('console', consoleMessage);
  const recipientContext = await browser.newContext({ serviceWorkers: 'block' });
  try {
    let external = 0;
    await recipientContext.route('**/*', route => {
      const url = new URL(route.request().url());
      if (['data:', 'blob:'].includes(url.protocol) || [appOrigin, new URL(apiUrl).origin].includes(url.origin)) return route.continue();
      external++; return route.abort('blockedbyclient');
    });
    const page = await recipientContext.newPage(); page.setDefaultTimeout(30000);
    mark('public missing-link recovery');
    await page.goto(appOrigin + '/registro/estado?orden=' + order.order_id, { waitUntil:'domcontentloaded' });
    const guestRecovery = page.getByRole('region', { name:'Recuperar un folio' });
    await guestRecovery.getByText('Compré en caja', {exact:true}).waitFor();
    await guestRecovery.getByText('Compré sin cuenta y perdí el enlace', {exact:true}).click();
    await guestRecovery.getByText('Me inscribió otra persona', {exact:true}).click();
    check(await guestRecovery.getByRole('link', {name:'Solicitar revisión'}).getAttribute('href') === '/mi-actv?pedidos=1&asistencia=1#recuperar-pedido');
    check(await guestRecovery.getByRole('link', {name:'Revisar mis invitaciones'}).getAttribute('href') === '/mi-actv?invitaciones=1#invitaciones');
    check(await page.getByRole('heading', {name:raceName, exact:true}).count() === 0);
    mark('recipient password sign-in');
    // The supported password entry lives on the organizer account screen;
    // signing in there does not confer organizer membership or staff access.
    await page.goto(appOrigin + '/organizadores', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByRole('heading', { name: 'Panel de organizadores', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Entrar con contraseña', exact: true }).click();
    await page.getByLabel('Correo electrónico', { exact: true }).fill(recipient.email);
    await page.getByLabel('Contraseña', { exact: true }).fill(recipient.password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).waitFor();
    mark('recipient invitation accept and lost-response recovery');
    // The schedule provides optional race-detail links; a slow schedule must
    // not block the authenticated landing page or its private records.
    const schedule = '**/rest/v1/rpc/actv_public_race_schedule';
    const releaseSchedule = Promise.withResolvers();
    const delayedSchedule = async route => {
      if (route.request().method() !== 'POST') return route.continue();
      await releaseSchedule.promise;
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': appOrigin }, body: '[]' }).catch(() => {});
    };
    await page.route(schedule, delayedSchedule);
    try {
      const scheduleRequested = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/rest/v1/rpc/actv_public_race_schedule', { timeout: 90000 });
      await page.goto(new URL('/mi-actv', appOrigin).href, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await scheduleRequested;
      await page.getByRole('tab', { name: 'Folios', selected: true, exact: true }).waitFor();
      check(await page.getByRole('tab').count() === 3);
      check(await page.getByRole('tab', {name:'Historial', exact:true}).count() === 0);
      await page.getByRole('heading', { name: 'Mis próximos folios', exact: true }).waitFor();
      await page.getByText('Sin folios próximos.', { exact: true }).waitFor();
      const recovery = page.getByRole('region', {name:'Recuperar un folio'});
      const counter = page.getByRole('link', {name:'Compré en caja', exact:true});
      check(await counter.getAttribute('href') === '#invitaciones');
      check(await counter.evaluate(link => link.getBoundingClientRect().bottom <= innerHeight));
      await counter.click();
      await page.getByRole('tab', {name:'Invitaciones', selected:true, exact:true}).waitFor();
      await page.getByText('Solicitar revisión de compra en caja', {exact:true}).click();
      await page.getByLabel('Recibo', {exact:true}).fill(order.order_id);
      await page.getByLabel('Folio del participante', {exact:true}).fill(registration.folio_asignado);
      await page.getByRole('button',{name:'Solicitar revisión de folio'}).click();
      await page.getByText(/^Datos enviados/).waitFor();
      check((await rpc(manager.client, 'actv_counter_reviews', { p_event_id: race })).length === 0);
      await page.goBack();
      await recovery.locator('summary').first().click();
      await recovery.getByText('Me inscribió otra persona', {exact:true}).waitFor();
      await recovery.getByRole('link', {name:'Compré sin cuenta y perdí mi enlace'}).click();
      await page.locator('#recuperar-pedido[open]').waitFor();
      await page.waitForFunction(() => {
        const heading = document.querySelector('#recuperar-pedido > summary')?.getBoundingClientRect();
        return heading && heading.bottom > 0 && heading.top < window.innerHeight;
      });
      await page.goBack();
      if (!(await recovery.locator('details').first().evaluate(element => element.open))) await recovery.locator('summary').first().click();
      await recovery.getByRole('link', {name:'Revisar mis invitaciones'}).click();
      await page.getByRole('tab', {name:'Invitaciones', selected:true, exact:true}).waitFor();
    } finally { releaseSchedule.resolve(); await page.unroute(schedule, delayedSchedule); }
    mark('dedicated runner tab panels');
    const tabs = page.locator('#perfil');
    const secondaryDisclosure = tabs.locator('details').filter({has: page.locator('summary').filter({hasText:'Más'})});
    async function openSecondary() {
      if (!await secondaryDisclosure.evaluate(element => element.open)) await secondaryDisclosure.locator('summary').click();
    }
    const profileHeader = await page.locator('#perfil').elementHandle();
    const destinations = [
      ['Folios', 'inscripciones', 'Mis próximos folios'],
      ['Pedidos en línea', 'pedidos', 'Mis pedidos'],
      ['Invitaciones', 'invitaciones', 'Invitaciones y folios de acompañantes'],
      ['Actividad', 'actividad', 'Mi historial deportivo'],
      ['Perfil', 'comunidad', 'Comunidad'],
      ['Mis marcas', 'marcas', 'Mis mejores marcas'],
      ['Pasaporte', 'pasaporte', 'Mi pasaporte de carreras'],
      ['Historial', 'folios-anteriores', 'Otras inscripciones'],
    ];
    async function expectPanel(label, hash, heading, expectedHeader = profileHeader) {
      const selected = tabs.getByRole('tab', { name: label, exact: true });
      const panel = page.getByRole('tabpanel', { name: label, exact: true });
      await panel.getByRole('heading', { name: heading, exact: true }).waitFor();
      check(await selected.getAttribute('aria-selected') === 'true');
      check(await page.getByRole('tabpanel').count() === 1);
      check(new URL(page.url()).hash === '#' + hash);
      check(await expectedHeader.evaluate(element => element === document.getElementById('perfil')));
    }
    for (const destination of destinations) {
      mark('runner panel ' + destination[1]);
      if (!['actividad', 'comunidad', 'inscripciones'].includes(destination[1])) await openSecondary();
      await tabs.getByRole('tab', { name: destination[0], exact: true }).click();
      await expectPanel(...destination);
    }
    mark('runner history');
    await page.goBack();
    await expectPanel(...destinations[6]);
    await page.goForward();
    await expectPanel(...destinations[7]);
    await tabs.getByRole('tab', { name: 'Perfil', exact: true }).focus();
    await tabs.getByRole('tab', { name: 'Perfil', exact: true }).press('Home');
    await expectPanel(...destinations[0]);
    await tabs.getByRole('tab', { name: 'Folios', exact: true }).press('ArrowRight');
    await expectPanel(...destinations[3]);
    mark('runner compact panel keyboard');
    const desktopViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 720 });
    await tabs.getByRole('tab',{selected:true}).press('End');
    await expectPanel(...destinations[4]);
    check(await page.evaluate(()=>document.activeElement?.getAttribute('role')==='tab' &&
      document.activeElement.getBoundingClientRect().right<=window.innerWidth && document.activeElement.getBoundingClientRect().left>=0));
    await tabs.getByRole('tab',{selected:true}).press('Home');
    await expectPanel(...destinations[0]);
    await openSecondary();
    await tabs.getByRole('tab', { name: 'Pasaporte', exact: true }).click();
    await expectPanel(...destinations[6]);
    await tabs.getByRole('tab',{selected:true}).press('Home');
    await expectPanel(...destinations[1]);
    await tabs.getByRole('tab',{selected:true}).press('End');
    await expectPanel(...destinations[6]);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (desktopViewport) await page.setViewportSize(desktopViewport);
    await tabs.getByRole('tab', { name: 'Folios', exact: true }).click();
    mark('runner stale dashboard');
    const dashboardEndpoint = '**/rest/v1/rpc/actv_runner_dashboard';
    const unavailableDashboard = route => route.fulfill({status:503, contentType:'application/json',headers:{'access-control-allow-origin':appOrigin},json:{message:'Synthetic dashboard failure'}});
    await page.route(dashboardEndpoint, unavailableDashboard);
    await page.getByRole('button', { name: 'Actualizar mis folios', exact: true }).click();
    const stale = page.getByText('Mostramos tus datos de la última consulta. No se pudieron actualizar.', { exact: true });
    await stale.waitFor();
    await openSecondary();
    await tabs.getByRole('tab', { name: 'Pasaporte', exact: true }).click();
    await stale.waitFor();
    await tabs.getByRole('tab', { name: 'Actividad', exact: true }).click();
    await stale.waitFor();
    await page.unroute(dashboardEndpoint, unavailableDashboard);
    await page.getByRole('button', { name: 'Volver a intentar', exact: true }).click();
    await stale.waitFor({state:'hidden'});
    await page.getByText('Actualizando tus inscripciones y asistencias…', {exact:true}).waitFor({state:'hidden'});
    await openSecondary();
    await tabs.getByRole('tab', { name: 'Mis marcas', exact: true }).click();
    mark('runner results dialog focus');
    const addMark = page.getByRole('button', {name:'Añadir marca',exact:true});
    await addMark.waitFor();
    await addMark.press('Enter');
    await page.waitForFunction(() => document.activeElement?.id === 'best-distance');
    await page.getByRole('button', {name:'Cancelar', exact:true}).click();
    await page.waitForFunction(() => document.activeElement?.textContent?.includes('Añadir marca'));
    mark('runner footer and order recovery');
    await page.goto(appOrigin + '/mi-actv?pedidos=1#comunidad', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByRole('tabpanel', { name: 'Perfil', exact: true }).getByRole('heading', { name: 'Comunidad', exact: true }).waitFor();
    const footerHeader = await page.locator('#perfil').elementHandle();
    await page.getByRole('link', { name: 'Mis pedidos y folios', exact: true }).click();
    await page.getByRole('tabpanel', { name: 'Pedidos en línea', exact: true }).waitFor();
    check(new URL(page.url()).hash === '#pedidos');
    check(await footerHeader.evaluate(element => element === document.getElementById('perfil')));
    await page.goto(appOrigin + '/mi-actv?pedidos=1&asistencia=1#recuperar-pedido', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByRole('tabpanel', { name: 'Pedidos en línea', exact: true }).getByRole('heading', { name: 'Mis pedidos', exact: true }).waitFor();
    check(await page.locator('#recuperar-pedido').getAttribute('open') !== null);
    mark('runner invitation response recovery');
    await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.route('**/rest/v1/rpc/actv_accept_participant_invitation', async route => {
      const response = await route.fetch(); assert(response.ok());
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"Synthetic lost response after commit"}' });
    }, { times: 1 });
    await page.getByRole('button', { name: 'Aceptar invitación', exact: true }).click();
    await page.getByText('No pudimos vincular el folio. Usa el correo confirmado de la invitación; también puede haber vencido o sido revocada.', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Aceptar invitación', exact: true }).click();
    await page.getByText('Vinculado a tu historial personal', { exact: true }).waitFor();
    check(!page.url().includes('vincular')); check(!page.url().includes(new URL(link).hash.slice(10)));
    check(new URL(page.url()).hash === '#invitaciones');
    check((await db.query('select user_id from actv_payments.runner_entries where registration_id=$1', [registration.id])).rows[0].user_id === recipient.id);
    await page.goto(appOrigin + '/mi-actv', {waitUntil:'domcontentloaded'});
    mark('runner personal pass');
    const passHeader = await page.locator('#perfil').elementHandle();
    const passPanel = page.getByRole('tabpanel', {name:'Folios'});
    await passPanel.getByRole('heading', {name:'Mi próximo pase',exact:true}).waitFor();
    await passPanel.getByRole('heading', {name:raceName,exact:true}).waitFor();
    await passPanel.getByText('Mostrar QR de mi pase', {exact:true}).click();
    await passPanel.getByRole('img', {name:'QR de mi pase para el folio ' + registration.folio_asignado}).waitFor();
    await page.screenshot({path:'.verification/runner-pass.png', fullPage:true});
    await openSecondary();
    await tabs.getByRole('tab', {name:'Invitaciones',exact:true}).click();
    await expectPanel(...destinations[2], passHeader);
    check(external === 0);

    mark('staff invitation detail close after recipient flow');
    const managerAuthority = (await db.query('select active,role from actv_payments.staff where user_id=$1', [manager.id])).rows[0];
    console.info('ACTV linking browser safe manager-return diagnostic: ' + JSON.stringify({
      pathname: new URL(managerPage.url()).pathname,
      navigations: managerNavigations,
      loads: managerLoads,
      refreshMessages: managerRefreshMessages,
      headings: await managerPage.locator('h1,h2,h3').allTextContents(),
      buttons: await managerPage.getByRole('button').allTextContents(),
      detailCloseButtons: await managerPage.getByRole('button', { name: 'Volver al folio', exact: true }).count(),
      linkingRegions: await managerPage.getByRole('region', { name: 'Vinculación personal del participante', exact: true }).count(),
      registrationRegions: await managerPage.getByRole('region', { name: 'Datos de esta inscripción', exact: true, includeHidden: true }).count(),
      expectedParticipantRows: await row.count(),
      expectedManagerHeader: await managerPage.getByText(manager.email, { exact: false }).count() > 0,
      managerAuthority,
    }));
    await managerPage.getByRole('button', { name: 'Volver al folio', exact: true }).click();
    mark('original attendance observation');
    await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Registrar asistencia', exact: true }).click();
    await managerPage.getByRole('status').filter({ hasText: 'Asistencia confirmada · Folio ' + registration.folio_asignado }).waitFor();
    await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByText('Presente', { exact: true }).waitFor();
    check(await managerPage.getByRole('searchbox', { name: 'Folio o participante' }).evaluate(element => element === document.activeElement));
    await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Detalle', exact: true }).click();
    await folioDialog.getByRole('button', { name: 'Asistencia', exact: true }).click();
    const attendance = managerPage.locator('section').filter({ has: managerPage.getByRole('heading', { name: 'Historial de asistencia', exact: true }) }).last();
    await attendance.getByText('Asistencia confirmada · Revisión 0', { exact: true }).waitFor();
    mark('audited attendance stale revision recovery');
    // Another authorized operator commits after this UI loaded its revision.
    await rpc(manager.client, 'actv_correct_attendance', { p_registration_id: registration.id, p_expected_revision: 0,
      p_request_id: randomUUID(), p_present: true, p_reason: 'Synthetic concurrent operator confirms existing observation' });
    await attendance.locator('select[name="present"]').selectOption('false');
    await attendance.getByLabel('Motivo', { exact: true }).fill('Synthetic browser observation corrected after verification');
    await attendance.getByRole('button', { name: 'Registrar corrección auditada', exact: true }).click();
    await attendance.getByRole('alert').filter({ hasText: 'Otra persona cambió la asistencia' }).waitFor();
    check(await attendance.getByRole('button', { name: 'Registrar corrección auditada', exact: true }).isDisabled());
    await attendance.getByRole('button', { name: 'Actualizar asistencia', exact: true }).click();
    await attendance.getByText('Asistencia confirmada · Revisión 1', { exact: true }).waitFor();
    await attendance.getByText('Revisa el estado actual y tu corrección antes de guardar.', { exact: true }).waitFor();
    check(await attendance.locator('select[name="present"]').isEnabled());
    check(await attendance.locator('select[name="present"]').inputValue() === 'false');
    check(await attendance.getByLabel('Motivo', { exact: true }).inputValue() === 'Synthetic browser observation corrected after verification');
    await attendance.locator('select[name="present"]').selectOption('false');
    await attendance.getByLabel('Motivo', { exact: true }).fill('Synthetic browser observation corrected after stale revision recovery');
    await attendance.getByRole('button', { name: 'Registrar corrección auditada', exact: true }).click();
    await attendance.getByText('Asistencia sin confirmar · Revisión 2', { exact: true }).waitFor();
    check((await db.query('select present from actv_payments.attendance_state where registration_id=$1', [registration.id])).rows[0].present === false);
    check((await db.query('select count(*)::int n from actv_payments.attendance where registration_id=$1', [registration.id])).rows[0].n === 1);

    mark('cash participant refund');
    await folioDialog.getByRole('button', { name: 'Reembolso', exact: true }).click();
    const refund = managerPage.getByRole('region', { name: 'Reembolsos por participante', exact: true });
    await refund.getByLabel(/Browser Linking Participant/).check();
    await refund.getByRole('radio', { name: 'Conservar el acceso de los demás participantes.', exact: true }).check();
    await refund.getByLabel('Motivo del reembolso (queda en el historial)', { exact: true }).fill('Synthetic browser participant cancellation refund');
    await refund.getByLabel(/^Confirmo que deseo preparar .* en efectivo\.$/).check();
    await refund.getByRole('button', { name: 'Preparar devolución de efectivo', exact: true }).click();
    await refund.getByRole('button', { name: 'Registrar resultado físico', exact: true }).click();
    await refund.getByLabel('Motivo de la resolución (queda en el historial)', { exact: true }).fill('Synthetic actual cash handoff verified');
    await refund.getByLabel(/^Confirmo que entregué .* en efectivo\.$/).check();
    await refund.getByRole('button', { name: 'Registrar entrega de efectivo', exact: true }).click();
    await refund.getByText(/500[.,]00.*Reembolso confirmado/).waitFor();
    check((await db.query('select count(*)::int n from actv_payments.runner_entries where registration_id=$1', [registration.id])).rows[0].n === 1);
    mark('staff refund detail close');
    await managerPage.getByRole('button', { name: 'Volver al folio', exact: true }).click();
    mark('event cancellation');
    const configuration = managerPage.getByRole('button', { name: 'Configuración', exact: true });
    if (!await configuration.isVisible()) await managerPage.locator('summary').filter({ hasText: 'Administrar carrera' }).click();
    await configuration.click();
    await managerPage.locator('summary').filter({ hasText: 'Estado y cancelación de la carrera' }).click();
    const lifecycle = managerPage.locator('section').filter({ has: managerPage.getByRole('heading', { name: 'Estado y cancelación de la carrera', exact: true }) }).last();
    await lifecycle.getByRole('radio', { name: 'Cancelar definitivamente', exact: true }).press('Space');
    await lifecycle.getByLabel('Motivo interno', { exact: true }).fill('Synthetic browser event cancellation reviewed');
    await lifecycle.getByLabel('Aviso para participantes', { exact: true }).fill('Synthetic event canceled. Contact operations about accepted payments.');
    await lifecycle.getByRole('button', { name: 'Revisar cancelación', exact: true }).click();
    await lifecycle.getByRole('heading', { name: 'Cancelar carrera definitivamente', exact: true }).waitFor();
    check((await db.query('select phase from actv_payments.event_lifecycle where event_id=$1', [race])).rows[0]?.phase !== 'cancelled');
    await lifecycle.getByLabel('Confirmo la acción y revisaré los pagos aceptados y sus reembolsos.', { exact: true }).check();
    await lifecycle.getByRole('button', { name: 'Cancelar carrera definitivamente', exact: true }).click();
    await lifecycle.getByRole('status').filter({ hasText: 'Carrera cancelada.' }).waitFor();
    check(await lifecycle.getByRole('link', { name: 'Revisar pagos y reembolsos de esta carrera' }).getAttribute('href') === '/pdv/finanzas?evento=' + race);
    check((await db.query('select phase from actv_payments.event_lifecycle where event_id=$1', [race])).rows[0].phase === 'cancelled');
    mark('retained personal ownership after cancellation');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Vinculado a tu historial personal', { exact: true }).waitFor();
    check((await db.query('select count(*)::int n from actv_payments.runner_entries where registration_id=$1', [registration.id])).rows[0].n === 1);
    return { assertions, runnerPassAndRecovery:true, dedicatedRunnerPanels: true, runnerPanelHistory: true, runnerMobileTabs: true, privateFragmentInvitation: true, lostResponseCreateAndAcceptRecovery: true, realRecipientBrowserLogin: true, auditedAttendanceCorrection: true, staleAttendanceRevisionRecovery: true,
      cashParticipantRefund: true, eventCancellation: true, preservedPersonalOwnership: true };
  } finally {
    managerPage.off('framenavigated', navigation);
    managerPage.off('load', loaded);
    managerPage.off('console', consoleMessage);
    await recipientContext.close();
  }
  } catch (error) {
    // A failed goto can include the private fragment in Playwright's message.
    // Expose only a fixed phase and error class, never URLs, DOM or tokens.
    throw new Error('ACTV linking browser phase failed: ' + phase + ' (' + (error instanceof Error ? error.name : 'Error') + ')');
  }
}
