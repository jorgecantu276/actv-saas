import assert from 'node:assert/strict';

export async function verifyFinanceWorkspaceBrowser({ db, page, appOrigin, race, cashierContext }) {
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
    const sample = async (signals,seconds=0) => db.query(`insert into actv_payments.health_samples(live_mode,observed_minute,signals,metrics)
      values(false,statement_timestamp()-$2::integer*interval '1 second',$1,'{"notifications_enabled":false}')`,[signals,seconds]);
    console.info('ACTV incident fixture: seed timed sample');
    await sample(['synthetic_solo_alarm'],2);
    const incident = await db.query("select id from actv_payments.ops_cases where source='health:synthetic_solo_alarm' and not live_mode");
    assert.equal(incident.rowCount,1,'Sampler should create one active incident');
    await db.query("update actv_payments.ops_cases set deadline=now()-interval '1 minute' where source='health:synthetic_solo_alarm' and not live_mode");
    await sample(['synthetic_solo_alarm'],1);
    assert.equal((await db.query("select count(*)::int as n from actv_payments.ops_cases where source='health:synthetic_solo_alarm' and escalated_at is not null")).rows[0].n,1);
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
    console.info('ACTV incident fixture: manager reading escalated case');
    const desk=page.getByRole('region',{name:'Gestión de incidencias'});
    const card=desk.getByRole('article',{name:'synthetic_solo_alarm'});
    await card.getByText(/Escalada ·/).waitFor();
    const claim=card.getByRole('button',{name:'Tomar incidencia'});
    if(await claim.count()){
      await card.locator('textarea').fill('Titular de prueba');
      await claim.click();
    }
    console.info('ACTV incident fixture: acknowledging');
    await card.getByRole('button',{name:'Reconocer alerta'}).waitFor();
    await page.evaluate(()=>window.scrollTo(0,0));
    const acknowledge=card.getByRole('button',{name:'Reconocer alerta'});
    await page.evaluate(()=>document.fonts.ready);
    const bottom=await acknowledge.evaluate(el=>el.getBoundingClientRect().bottom);
    console.info('ACTV first action at 320px: '+bottom);
    await page.screenshot({path:'.verification/board-phone.png',animations:'disabled'});
    assert(bottom<=680,'First acknowledgment below the 320px viewport: '+bottom);
    await page.setViewportSize({width:1280,height:900});
    await page.screenshot({path:'.verification/board-wide.png',animations:'disabled'});
    await page.setViewportSize({width:320,height:680});
    await card.getByRole('button',{name:'Reconocer alerta'}).click();
    await card.locator('textarea').fill('Corrección de prueba #123');
    await card.getByRole('button',{name:'Solicitar verificación'}).click();
    await card.locator('small').filter({hasText:/Esperando verificación automática/}).first().waitFor();
    await sample(['synthetic_solo_alarm']);
    await page.reload();
    await card.locator('small').filter({hasText:/Esperando verificación automática/}).first().waitFor();
    console.info('ACTV incident fixture: verifying fresh sample');
    await sample([]);
    await page.reload();
    await desk.getByRole('button',{name:'Ver verificadas'}).click();
    await card.locator('small').filter({hasText:/Recuperación verificada/}).first().waitFor();
    console.info('ACTV incident fixture: checking audit');
    await card.getByText('Bitácora completa').click();
    await card.getByText(/Escalamiento ·/).waitFor();
    await card.getByText(/Alerta reconocida ·/).waitFor();
    assert.equal((await db.query("select count(*)::int as count from actv_payments.ops_case_events e join actv_payments.ops_cases i on i.id=e.case_id where source='health:synthetic_solo_alarm' and action='escalated'")).rows[0].count,1);
    await card.getByText('Corrección de prueba #123').waitFor();
    await card.getByText(/Muestra de recuperación/).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({path:'.verification/incident-mobile.png',fullPage:true});
    await page.setViewportSize({width:1280,height:900});
    await page.screenshot({path:'.verification/incident-desktop.png',fullPage:true});
    await desk.getByRole('button',{name:'Ver abiertas'}).click();
    await page.setViewportSize({width:320,height:680});
    await firstOrder.waitFor();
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
    maintenance: { soloIncidentLifecycle:true, managerRead: true, anonymousDenied: true, cashierDenied: true, backendCounts: true, incidentDrillDown: true } };
}
