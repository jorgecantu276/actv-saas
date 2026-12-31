import { approvedOrganizer } from '../portals/approved-organizer.mjs';
// Actual browser + app + owned local Supabase. Never use a retained browser
// profile, hosted credentials, traces, stored sessions, or real providers.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';
import { verifyLinkingBrowser } from './linking-browser.mjs';
import { verifyCheckoutReconnect } from '../registration/checkout-reconnect-browser.mjs';
import { verifyAuthRecoveryBrowser } from '../staging/auth-mail-contracts.mjs';
import { verifyOrganizerWorkspaceBrowser, verifyOrganizerDraftRecovery } from '../staging/organizer-workspace-browser.mjs';
import { verifyRouteProgress } from '../staging/navigation-browser.mjs';
import { verifyBrowserAccessibility } from '../staging/browser-accessibility.mjs';
import { verifyDiscoveryBrowser } from '../staging/public-discovery-browser.mjs';
import { verifyFinanceWorkspaceBrowser } from '../staging/finance-workspace-browser.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const delay = milliseconds => new Promise(done => setTimeout(done, milliseconds));
async function stopOwnedServer(server) {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, 'exit');
  if (process.platform === 'win32') {
    // This PID is the still-live ChildProcess spawned below, never a searched
    // listener or a reused retained app. Its descendants belong to this server.
    execFileSync('taskkill.exe', ['/PID', String(server.pid), '/T', '/F'], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    });
  } else process.kill(-server.pid, 'SIGTERM');
  let timer;
  try { await Promise.race([exited, new Promise((_, fail) => { timer = setTimeout(() => fail(Error('Owned browser-test server did not stop')), 10000); })]); }
  finally { clearTimeout(timer); }
}

export async function verifyOperationsBrowser(context) {
  const { db, apiUrl, anonKey, serviceKey } = context;
  assert.equal(new URL(apiUrl).hostname, '127.0.0.1');
  const pinnedBrowserVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies.playwright;
  assert.match(pinnedBrowserVersion, /^\d+\.\d+\.\d+$/, 'Pin the exact Playwright version');
  assert.equal(JSON.parse(readFileSync(join(root, 'node_modules/playwright/package.json'), 'utf8')).version, pinnedBrowserVersion);
  assert(!readdirSync(root).some(name => name.startsWith('.env')), 'Browser staging refuses inherited dotenv files');
  const buildFile = join(root, '.next/BUILD_ID');
  const productionBuild = existsSync(buildFile) ? readFileSync(buildFile, 'utf8') : null;
  const rootTypeScriptConfig = readFileSync(join(root, 'tsconfig.json'), 'utf8');
  const nextEnvPath = join(root, 'next-env.d.ts');
  const originalNextEnv = existsSync(nextEnvPath) ? readFileSync(nextEnvPath) : null;
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(apiUrl, serviceKey, options);
  const staffIds = [];
  let assertions = 0, blockedExternal = 0, externalProviderRequests = 0, browserRequests = 0;
  let browserPhase = 'fixture setup';
  const mark = phase => { browserPhase = phase; console.info('ACTV browser phase: ' + phase); };
  const blockExternal = (route, context, url) => {
    blockedExternal++;
    if (/stripe|mercadopago|facebook|actv\.mx/i.test(url.hostname)) externalProviderRequests++;
    // Origin drops all path, query, fragment and user information. Do not log
    // request URLs, error objects, headers, referring pages or private payloads.
    console.warn('ACTV blocked browser request: ' + JSON.stringify({
      phase: browserPhase, context, origin: url.origin, resourceType: route.request().resourceType(),
    }));
    return route.abort('blockedbyclient');
  };
  const equal = (actual, expected, label) => { assert.deepEqual(actual, expected, label); assertions++; };
  const check = (condition, label) => { assert(condition, label); assertions++; };
  const rpc = async (client, name, input = {}) => {
    const result = await client.rpc(name, input);
    assert.equal(result.error, null, `Browser fixture ${name} must succeed`);
    return result.data;
  };
  const identity = async role => {
    const email = `browser-${role || 'organizer'}-${randomUUID()}@example.invalid`;
    const password = 'Synthetic-only-Aa1!-' + randomUUID();
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    assert.equal(created.error, null, 'Owned browser fixture Auth creation must succeed');
    const id = created.data.user.id;
    if (role) { await db.query('insert into actv_payments.staff(user_id,role,all_events) values($1,$2,$3)', [id, role, role === 'manager']); staffIds.push(id); }
    const client = createClient(apiUrl, anonKey, options);
    assert.equal((await client.auth.signInWithPassword({ email, password })).error, null);
    return { id, email, password, client };
  };
  const temporaryRoot = realpathSync(tmpdir());
  const temporary = mkdtempSync(join(temporaryRoot, 'actv-browser-'));
  const marker = randomUUID();
  writeFileSync(join(temporary, '.owned'), marker);
  const browserBuildId = randomUUID().replaceAll('-', '');
  const browserBuildRoot = join(root, '.next', 'actv-browser-' + browserBuildId);
  assert(!existsSync(browserBuildRoot));
  mkdirSync(browserBuildRoot, { recursive: true });
  writeFileSync(join(browserBuildRoot, '.owned'), marker);
  writeFileSync(join(browserBuildRoot, 'tsconfig.json'), JSON.stringify({
    extends: join(root, 'tsconfig.json'), compilerOptions: { baseUrl: root },
    include: [join(root, 'next-env.d.ts'), join(root, '**/*.ts'), join(root, '**/*.tsx'), join(root, '**/*.mts')],
    exclude: [join(root, 'node_modules'), join(root, 'tests'), join(root, 'supabase/functions')],
  }));
  const restoreNextEnv = () => {
    const current = existsSync(nextEnvPath) ? readFileSync(nextEnvPath) : null;
    const unchanged = current === null ? originalNextEnv === null : originalNextEnv !== null && current.equals(originalNextEnv);
    if (!unchanged) {
      // Next regenerates this ignored root declaration even with a private
      // tsconfig. Restore only our generated path, never an unrelated edit.
      assert(current !== null && current.toString('utf8').includes('actv-browser-' + browserBuildId),
        'Refusing to overwrite an unexpected next-env declaration change');
      if (originalNextEnv === null) rmSync(nextEnvPath);
      else writeFileSync(nextEnvPath, originalNextEnv);
    }
    const restored = existsSync(nextEnvPath) ? readFileSync(nextEnvPath) : null;
    assert(restored === null ? originalNextEnv === null : originalNextEnv !== null && restored.equals(originalNextEnv),
      'Original next-env declaration must be preserved');
  };
  let server, browser;
  try {
    const manager = await identity('manager'), cashier = await identity('cashier'), organizer = await identity(), recipient = await identity();
    const organization = await approvedOrganizer(organizer.client, manager.client, 'Synthetic browser organizer');
    const race = randomUUID(), athlete = randomUUID();
    const raceName = 'Synthetic browser operations ' + race.slice(0, 8);
    await db.query(`insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
      values($1,$2,current_date+7,'Synthetic browser organizer','5K',500,'Browser package',20,1)`, [race, raceName]);
    await db.query('insert into actv_payments.events(event_id,organizer_id) values($1,$2)', [race, organization.organizer_id]);
    await rpc(organizer.client,'actv_set_organizer_payment_provider_guarded',{
      p_event_id:race,p_provider:'stripe',p_expected_provider:null,p_confirm_unavailable:[],
    });
    await db.query('insert into actv_payments.staff_events(user_id,event_id) values($1,$2)', [cashier.id, race]);
    await db.query(`insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,club)
      values($1,'Browser Original','Participant','8685550100','8685550101','M','Synthetic browser club')`, [athlete]);
    const order = await rpc(cashier.client, 'actv_create_staff_order', { p_event_id: race, p_request_id: randomUUID(),
      p_channel: 'cash', p_items: [{ athlete_id: athlete, package: 1 }], p_relay: false });
    const shift = await rpc(cashier.client, 'actv_open_shift', { p_opening: 0 });
    await rpc(cashier.client, 'actv_prepare_cash_tender', { p_order_id: order.order_id, p_shift_id: shift.id, p_received: 50000 });
    const issued = await rpc(cashier.client, 'actv_confirm_cash', { p_order_id: order.order_id, p_shift_id: shift.id, p_received: 50000 });
    const registration = issued.registrations[0];
    await db.query("update public.atletas set nombre='Browser later profile',talla_playera='XL' where id=$1", [athlete]);
    const port = context.browserPort, appOrigin = `http://127.0.0.1:${port}`;
    assert(Number.isInteger(port) && port>=1024 && port<=65535,'Browser port must be reserved by the owned staging fixture');
    // Next's documented source test hook avoids font API/file network requests.
    // Font rendering is explicitly synthetic and cannot qualify printed output.
    const fontMock = join(temporary, 'fonts.cjs');
    writeFileSync(fontMock, `module.exports=new Proxy({}, {get(_target,url){const family=new URL(url).searchParams.get('family').split(':')[0];if(!['Geist','Geist Mono','Barlow Condensed'].includes(family))throw Error('Unexpected test font');return "@font-face {font-family:'"+family+"';src:local('Arial');font-style:"+(family==='Barlow Condensed'?'italic':'normal')+";font-weight:100 900;}";}});`);
    const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      !/^(?:ACTV_|SUPABASE_|NEXT_PUBLIC_|STRIPE_|HOSTINGER_|AWS_|AZURE_|GOOGLE_|NEXT_FONT_|GH_TOKEN$|GITHUB_TOKEN$)/i.test(name)));
    const monitorToken='synthetic-'+randomUUID()+randomUUID();
    Object.assign(environment, { ACTV_OPS_HEALTH_TOKEN:monitorToken, NEXT_PUBLIC_SUPABASE_URL: apiUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
      SUPABASE_URL: apiUrl, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      NEXT_TELEMETRY_DISABLED: '1', NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fontMock,
      ACTV_VERIFY_BROWSER_ID: browserBuildId,
      ACTV_STRIPE_MODE: 'test', ACTV_PUBLIC_RACE_MODE: 'test', ACTV_APP_URL: appOrigin, ACTV_STAFF_ORIGIN: appOrigin,
      ACTV_LEGACY_WORDPRESS_ORIGIN: 'https://example.invalid' });
    server = spawn(process.execPath, [join(root, 'node_modules/next/dist/bin/next'), 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: root, env: environment, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    });
    let ready = false;
    const privateOutput = [];
    server.stdout.on('data', data => { const text = data.toString(); if (text.includes('Ready')) ready = true; privateOutput.push(text); });
    server.stderr.on('data', data => privateOutput.push(data.toString()));
    let startupFailure;
    server.once('error', error => { startupFailure = error; });
    for (let attempt = 0; attempt < 120; attempt++) {
      if (startupFailure || server.exitCode !== null) throw Error('Owned browser-test server failed to start; private output withheld');
      if (ready) {
        const response = await fetch(appOrigin + '/operaciones', { signal: AbortSignal.timeout(90000) });
        if (response.ok) break;
      }
      if (attempt === 119) throw Error('Owned browser-test server readiness timed out');
      await delay(500);
    }
    const unauthorizedHealth=await fetch(appOrigin+'/api/ops-health',{signal:AbortSignal.timeout(90000)});
    assert.equal(unauthorizedHealth.status,401);
    const aggregateResponse=await fetch(appOrigin+'/api/ops-health',{headers:{Authorization:'Bearer '+monitorToken},signal:AbortSignal.timeout(90000)});
    assert.equal(aggregateResponse.status,503,'An unscheduled sandbox must not report healthy');
    const aggregate=await aggregateResponse.json();
    assert.equal(aggregate.mode,'sandbox');
    assert.equal(aggregate.status,'degraded');
    assert(aggregate.signals.includes('health_sampler_missing'));
    assert.deepEqual(Object.keys(aggregate).sort(),['backlog','build','mode','observedAt','sampleAgeSeconds','signals','status']);
    const backlogCounts=['provider_orders_overdue','expired_orders_without_provider_reference','orders_require_review',
      'mercadopago_attempts_overdue','mercadopago_lookup_unmatched_overdue'];
    const backlogAges=['oldest_provider_order_age_seconds','oldest_expired_without_provider_reference_seconds',
      'oldest_review_order_age_seconds'];
    assert.deepEqual(Object.keys(aggregate.backlog).sort(),[...backlogCounts,...backlogAges].sort(),
      'The authenticated monitor exposes only the eight numeric backlog fields');
    const {rows:[{backlog:databaseBacklog}]}=await db.query('select actv_payments.payment_backlog(false) as backlog');
    for(const key of backlogCounts){
      assert(Number.isSafeInteger(aggregate.backlog[key])&&aggregate.backlog[key]>=0);
      assert.equal(aggregate.backlog[key],databaseBacklog[key],'The app retains the sandbox backlog count for '+key);
    }
    for(const key of backlogAges){
      const age=aggregate.backlog[key];
      assert(age===null||(Number.isSafeInteger(age)&&age>=0));
      assert.equal(age===null,databaseBacklog[key]===null,'The app retains missing age semantics for '+key);
    }
    const {rows:[{review_count}]}=await db.query("select count(*)::integer as review_count from actv_payments.actionable_payment_reviews(false)");
    assert.equal(aggregate.backlog.orders_require_review,review_count);
    const signupPayload = {firstName:'Synthetic',lastName:'Pilot',email:'privacy-pilot@example.invalid',consent:true};
    const sendSignup = body => fetch(appOrigin + '/api/whatsapp-signup', {method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
    const allowedSignup = await sendSignup(signupPayload);
    assert.equal(allowedSignup.status,200);
    assert.deepEqual(await allowedSignup.json(),{success:true,messageHtml:'<p>Suscripción simulada. No se enviaron tus datos al canal de WhatsApp.</p>'});
    assert.equal((await sendSignup({...signupPayload,consent:false})).status,422);
    await db.query('update actv_payments.public_capture_configuration set sandbox_enabled=false where singleton');
    try {
      assert.deepEqual(await (await fetch(appOrigin + '/api/privacy-status',{signal:AbortSignal.timeout(90000)})).json(),{allowed:false});
      const blockedSignup = await sendSignup(signupPayload);
      assert.equal(blockedSignup.status,503);
      assert.deepEqual(await blockedSignup.json(),{success:false,code:'privacy_unavailable'});
    } finally { await db.query('update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton'); }
    browser = await chromium.launch({ headless: true });
    const browserVersion = browser.version();
    browserPhase = 'auth recovery';
    const authRecovery = await verifyAuthRecoveryBrowser({ context, browser, appOrigin });
    // Next dev recompiles shared client modules on the first public-route visit.
    // Finish those anonymous compilations before opening any staff draft/modal;
    // production builds serve precompiled routes and do not run this HMR path.
    mark('anonymous public route warming');
    let routeProgress, publicDiscovery;
    const warming = await browser.newContext({ serviceWorkers: 'block' });
    try {
      await warming.route('**/*', route => {
        const url = new URL(route.request().url());
        if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
        if (![appOrigin, new URL(apiUrl).origin].includes(url.origin)) {
          return blockExternal(route, 'anonymous', url);
        }
        browserRequests++;
        return route.continue();
      });
      const warmPage = await warming.newPage();
      for (const path of ['/organizadores', '/mi-actv']) {
        const response = await warmPage.goto(appOrigin + path, { waitUntil: 'networkidle', timeout: 90000 });
        assert(response?.ok(), `Owned anonymous public route ${path} must finish compiling`);
      }
      await warmPage.setViewportSize({ width: 320, height: 658 });
      const photo = warmPage.getByRole('img', { name: 'Tres corredoras celebran en el podio del 5K Atleta Playero', exact: true });
      await photo.waitFor();
      await photo.evaluate(image => image.decode());
      // Editorial motion intentionally scales the image beyond its clipped
      // figure. Test the visible photograph and document width at 320px.
      const photoGeometry = await photo.evaluate(image => {
        const frame = image.closest('figure');
        if (!frame) return null;
        const rect = frame.getBoundingClientRect(), pixels = image.getBoundingClientRect();
        const { overflowX, overflowY } = getComputedStyle(frame);
        return { frame: rect.toJSON(), image: pixels.toJSON(), overflowX, overflowY,
          loaded: image.complete && image.naturalWidth > 0 && image.naturalHeight > 0 };
      });
      check(photoGeometry?.loaded, 'Mi ACTV mobile photo must load a real image');
      const { frame, image, overflowX, overflowY } = photoGeometry;
      check(frame.width > 0 && frame.height > 0 && frame.left >= 0 && frame.right <= 320,
        'Mi ACTV mobile photo frame must fit within the 320px viewport');
      check(['hidden', 'clip'].includes(overflowX) && ['hidden', 'clip'].includes(overflowY),
        'Mi ACTV mobile photo frame must clip its editorial motion');
      check(image.left <= frame.left + 1 && image.right >= frame.right - 1 && image.top <= frame.top + 1 && image.bottom >= frame.bottom - 1,
        'Mi ACTV mobile image must cover its photo frame throughout the editorial motion');
      equal(await warmPage.evaluate(() => document.documentElement.scrollWidth), 320,
        'Mi ACTV at 320px must have no horizontal document overflow');
      mark('public discovery');
      publicDiscovery = await verifyDiscoveryBrowser({ page: warmPage, appOrigin, db });
      mark('client navigation preserves current page on delayed destination');
      routeProgress = await verifyRouteProgress({ page: warmPage, appOrigin });
    } finally { await warming.unrouteAll({ behavior: 'wait' }); await warming.close(); }
    mark('checkout reconnect');
    // The new edition opens a separate document, so its server-side public
    // race check needs an actual fixture in the isolated database. Browser
    // interception alone cannot create a route recognized by the server.
    const editionOrganizer = randomUUID();
    const editionRace = '7870ccd4-f4c0-4719-9cdd-d7b49b85a594';
    await db.query("insert into actv_payments.organizers(id,name) values($1,'Synthetic checkout edition')",[editionOrganizer]);
    await db.query('insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values($1,false,$2,true)',
      [editionOrganizer,'acct_Edition'+editionOrganizer.replaceAll('-','')]);
    await db.query(`insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
      values($1,'Synthetic current edition',current_date+7,'Synthetic checkout edition','5K',350,'General',5,1)`,[editionRace]);
    await db.query("insert into actv_payments.events(event_id,organizer_id,slug,online_enabled) values($1,$2,'synthetic-checkout-edition',true)",
      [editionRace,editionOrganizer]);
    const publicEdition = (await db.query("select public.actv_public_race_info('synthetic-checkout-edition',false) as race")).rows[0].race;
    check(publicEdition?.slug === 'synthetic-checkout-edition','Current edition must be visible to the actual local document route');
    let checkoutReconnect;
    try { checkoutReconnect = await verifyCheckoutReconnect({ browser, appOrigin, apiUrl }); }
    finally { await db.query('update actv_payments.events set online_enabled=false where event_id=$1',[editionRace]); }
    const contexts = [];
    const open = async (user, viewport, expectedName = 'Browser Original Participant') => {
      const isolated = await browser.newContext({ viewport, serviceWorkers: 'block' });
      contexts.push(isolated);
      await isolated.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
        if (![appOrigin, new URL(apiUrl).origin].includes(url.origin)) {
          return blockExternal(route, user === manager ? 'manager' : user === cashier ? 'cashier' : 'organizer', url);
        }
        browserRequests++;
        return route.continue();
      });
      const page = await isolated.newPage();
      page.setDefaultTimeout(20000);
      await page.goto(appOrigin + '/pdv', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.getByLabel('Correo', { exact: true }).fill(user.email);
      await page.getByLabel('Contraseña', { exact: true }).fill(user.password);
      await page.getByRole('button', { name: 'Entrar', exact: true }).click();
      await page.getByLabel('Buscar carrera', { exact: true }).fill(raceName);
      await page.getByRole('listitem').filter({ hasText: raceName }).getByRole('button', { name: 'Folios', exact: true }).click();
      await page.getByRole('heading', { name: 'Folio o participante', exact: true }).waitFor();
      await page.getByLabel('Folio o participante', { exact: true }).fill(registration.folio_asignado);
      await page.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: expectedName }).waitFor();
      return page;
    };
    mark('new organizer requires an independent ACTV decision');
    const applicant = await identity();
    const title = 'Organizador de prueba ' + randomUUID().slice(0,8);
    const pending = await rpc(applicant.client,'actv_organizer_signup',{p_name:title});
    equal(pending.status,'pending');
    const reviewPage = await open(manager,{width:1440,height:1080});
    await reviewPage.locator('summary').filter({hasText:'Administración ACTV'}).click();
    await reviewPage.getByRole('button',{name:'Usuarios y asignaciones',exact:true}).click();
    await reviewPage.locator('summary').filter({hasText:'Solicitudes de organizadores'}).click();
    const applicationRow = reviewPage.locator('[data-console-staff-directory] details section').filter({hasText:title});
    await applicationRow.getByRole('button',{name:'Aprobar',exact:true}).click();
    equal((await rpc(applicant.client,'actv_organizer_events')).organizer_id,null);
    await applicationRow.getByRole('button',{name:'Confirmar aprobación',exact:true}).click();
    await reviewPage.getByText('Se aprobó el acceso de organizador.',{exact:true}).waitFor();
    equal((await rpc(applicant.client,'actv_organizer_events')).organizer_name,title);
    equal((await rpc(applicant.client,'actv_operations_context')).staff,false);
    await reviewPage.context().close();

    mark('manager authentication and responsive navigation');
    const managerPage = await open(manager, { width: 1440, height: 1080 });
    equal(await managerPage.locator('[data-console-identity] strong').textContent(), 'Administrador');
    const adminSummary = managerPage.locator('summary').filter({ hasText: 'Administración ACTV' });
    await adminSummary.click();
    check(await managerPage.getByRole('button', { name: 'Usuarios y asignaciones', exact: true }).isVisible(), 'Manager can access staff assignments');
    check(await managerPage.getByRole('button', { name: 'Caja y recuperación', exact: true }).isVisible(), 'Manager can access Caja');
    for (const width of [320, 640, 820]) {
      await managerPage.setViewportSize({ width, height: 900 });
      const trigger = managerPage.getByRole('button', { name: 'Menú de operaciones', exact: true });
      const menu = managerPage.getByRole('navigation', { name: 'Administración y reportes', exact: true });
      if (width <= 800) {
        await trigger.focus();
        await managerPage.keyboard.press('Enter');
      }
      if (!await menu.isVisible()) await adminSummary.click();
      await menu.waitFor();
      const bounds = await menu.boundingBox();
      check(bounds !== null && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `Manager menu must fit at ${width}px`);
      for (const item of await menu.getByRole('button').all()) {
        const box = await item.boundingBox();
        check(box !== null && box.x >= 0 && box.x + box.width <= width + 1, `Manager menu button must fit at ${width}px`);
      }
      if (width <= 800) {
        await managerPage.keyboard.press('Escape');
        check(!await menu.isVisible(), `Escape must close the manager menu at ${width}px`);
        check(await trigger.evaluate(element => element === document.activeElement), `Escape must return focus to menu trigger at ${width}px`);
      }
    }
    await managerPage.setViewportSize({ width: 1440, height: 1080 });
    mark('staff station deep link requires a race and retains the requested station');
    await managerPage.goto(appOrigin + '/pdv/reportes', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await managerPage.getByRole('heading', { name: 'Selecciona una carrera para Reportes', exact: true }).waitFor();
    await managerPage.getByLabel('Buscar carrera', { exact: true }).fill(raceName);
    const requestedRace = managerPage.locator('[data-console-race-list] > li').filter({ hasText: raceName });
    await requestedRace.getByRole('button', { name: 'Reportes', exact: true }).click();
    await managerPage.getByRole('region', { name: 'Reporte de inscripciones' }).waitFor();
    equal(new URL(managerPage.url()).pathname, '/pdv/reportes');
    equal(new URL(managerPage.url()).searchParams.get('evento'), race);
    mark('same race settings and logistics retain unsaved fields across stations');
    const openSettings = async () => {
      const settings = managerPage.getByRole('button', { name: 'Configuración', exact: true });
      if (!await settings.isVisible()) await managerPage.locator('summary').filter({ hasText: 'Administrar carrera' }).click();
      await settings.click();
      await managerPage.getByRole('form', { name: 'Datos y ajustes de la carrera' }).waitFor();
    };
    await openSettings();
    const settingsForm = managerPage.getByRole('form', { name: 'Datos y ajustes de la carrera' });
    const nameField = settingsForm.getByLabel('Nombre', { exact: true });
    const venueField = managerPage.getByRole('region', { name: 'Datos de salida y entrega de kits', exact: true }).getByLabel('Lugar de salida', { exact: true });
    const originalName = await nameField.inputValue(), originalVenue = await venueField.inputValue();
    await nameField.fill('Synthetic unsaved race configuration');
    await venueField.fill('Synthetic unsaved logistics');
    // Fail only the owned authority read. Retrying must use the real signed-in
    // operator and assignment, without saving or restoring from browser storage.
    async function interruptAccess(page, rpcName, navigate, denied = false, keyboardRetry = false) {
      const endpoint = new URL('/rest/v1/rpc/' + rpcName, apiUrl).href;
      const fail = route => route.request().method() === 'OPTIONS' ? route.continue() : route.fulfill({
        status: denied ? 403 : 503,
        headers: { 'access-control-allow-origin': appOrigin },
        json: { code: denied ? '42501' : 'synthetic_unavailable', message: 'Synthetic authority check' },
      });
      await page.route(endpoint, fail);
      try {
        await navigate();
        const alert = page.getByRole('alert').filter({ hasText: denied ? 'Tu cuenta no tiene acceso a esta carrera' :
          rpcName === 'actv_operations_context' ? 'No fue posible verificar tu acceso' : 'No fue posible consultar esta carrera' });
        await alert.waitFor();
        equal(await page.getByRole('form', { name: 'Datos y ajustes de la carrera' }).count(), 0);
        equal(await page.getByRole('region', { name: 'Punto de venta' }).count(), 0);
        equal(await page.getByLabel(/Nombre\(s\)/).filter({ visible: true }).count(), 0);
        if (!denied) {
          equal(await page.getByRole('navigation', { name: 'Secciones de esta carrera' }).count(), 0);
          equal(await page.locator('dialog[open]').count(), 0, 'No protected native modal may retain top-layer access');
          const retry = alert.getByRole('button', { name: 'Volver a consultar' });
          await retry.click({ trial: true });
          check(await retry.evaluate(node => node === document.activeElement && node === document.elementFromPoint(
            node.getBoundingClientRect().x + node.offsetWidth / 2, node.getBoundingClientRect().y + node.offsetHeight / 2
          )), 'Authority retry must receive keyboard focus and pointer hits');
        }
      } finally {
        await page.unroute(endpoint, fail);
      }
      if (keyboardRetry) await page.keyboard.press('Enter');
      else await page.getByRole('alert').getByRole('button', { name: 'Volver a consultar', exact: true }).click();
      await page.getByRole('navigation', { name: 'Secciones de esta carrera' }).waitFor();
    }
    mark('staff transient context and race verification retain guarded settings');
    const goToRoster = () => managerPage.getByRole('button', { name: 'Folios y asistencia', exact: true }).click();
    for (const rpcName of ['actv_operations_context', 'actv_operations_event']) {
      await interruptAccess(managerPage, rpcName, goToRoster);
      await managerPage.getByRole('searchbox', { name: 'Folio o participante' }).waitFor();
      await openSettings();
      equal(await nameField.inputValue(), 'Synthetic unsaved race configuration');
      equal(await venueField.inputValue(), 'Synthetic unsaved logistics');
    }
    const masthead = await managerPage.locator('[data-actv-masthead]').elementHandle();
    const rosterLink = managerPage.getByRole('button', { name: 'Folios y asistencia', exact: true });
    equal((await rosterLink.locator('[data-console-desktop-label]').textContent()).trim(),'Folios y asistencia');
    equal((await rosterLink.locator('[data-console-mobile-label]').textContent()).trim(),'Folios');
    equal((await managerPage.locator('[data-console-race-switch] small').textContent()).trim(),'Cambiar carrera ·');
    await rosterLink.press('Enter');
    await managerPage.getByRole('searchbox', { name: 'Folio o participante' }).waitFor();
    await managerPage.waitForFunction(() => document.activeElement?.matches('#contenido-operaciones h1') &&
      document.activeElement.getBoundingClientRect().bottom>0 && document.activeElement.getBoundingClientRect().top<innerHeight);
    equal(await managerPage.getByRole('navigation',{name:'Secciones de esta carrera'}).locator('button[aria-current=page]').count(),1);
    await settingsForm.waitFor({ state: 'hidden' });
    await openSettings();
    equal(await nameField.inputValue(), 'Synthetic unsaved race configuration');
    equal(await venueField.inputValue(), 'Synthetic unsaved logistics');
    check(await masthead.evaluate(element => element === document.querySelector('[data-actv-masthead]')), 'Staff masthead remains in the same document across stations');
    await managerPage.getByRole('button', { name: 'Cambiar carrera · ' + raceName, exact: true }).click();
    const draftSwitch = managerPage.getByRole('dialog', { name: 'Cambiar carrera', exact: true });
    await draftSwitch.getByRole('button', { name: 'Cancelar', exact: true }).click();
    equal(await nameField.inputValue(), 'Synthetic unsaved race configuration');
    await managerPage.locator('summary').filter({ hasText: 'Portales' }).click();
    await managerPage.getByRole('link', { name: 'Inicio', exact: true }).click();
    await managerPage.getByRole('dialog', { name: 'Salir de Operaciones', exact: true }).getByRole('button', { name: 'Cancelar', exact: true }).click();
    equal(new URL(managerPage.url()).pathname, '/pdv/ajustes');
    mark('explicit race denial discards unsaved settings before reauthorization');
    await interruptAccess(managerPage, 'actv_operations_event', goToRoster, true);
    await openSettings();
    equal(await nameField.inputValue(), originalName);
    equal(await venueField.inputValue(), originalVenue);
    await nameField.fill(originalName);
    await venueField.fill(originalVenue);
    await managerPage.getByRole('button', { name: 'Folios y asistencia', exact: true }).click();
    await managerPage.getByRole('searchbox', { name: 'Folio o participante' }).fill(registration.folio_asignado);
    await managerPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Original Participant' }).waitFor();
    equal((await db.query('select nombre_carrera from public.eventos where id=$1',[race])).rows[0].nombre_carrera, originalName);
    mark('manager registration correction');
    await managerPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Original Participant' }).getByRole('button').click();
    await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Detalle', exact: true }).click();
    const detail = managerPage.getByRole('region', { name: 'Datos e historial de inscripción', exact: true });
    await detail.getByRole('button', { name: 'Corregir datos con motivo', exact: true }).click();
    await detail.getByLabel('Nombre', { exact: true }).fill('Browser Corrected');
    await detail.getByLabel('Motivo de la corrección', { exact: true }).fill('Synthetic browser identity-checked typo correction');
    await detail.getByRole('button', { name: 'Guardar corrección', exact: true }).click();
    await detail.getByText('Corrección registrada. Se conservan la inscripción, el pago y el folio originales.', { exact: true }).waitFor();
    equal((await db.query('select revision from actv_payments.registration_snapshots where registration_id=$1', [registration.id])).rows[0].revision, 1);
    equal((await db.query('select original from actv_payments.registration_snapshots where registration_id=$1', [registration.id])).rows[0].original.participant.nombre, 'Browser Original');
    equal((await db.query('select effective from actv_payments.registration_snapshots where registration_id=$1', [registration.id])).rows[0].effective.participant.nombre, 'Browser Corrected');
    mark('original manager correction detail close');
    await managerPage.getByRole('button', { name: 'Volver al folio', exact: true }).click().catch(() => {
      throw new Error('ACTV operations browser phase failed: original manager correction detail close');
    });
    const row = managerPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Corrected Participant' });
    await row.waitFor(); await row.getByRole('button').click();
    await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Recibo', exact: true }).click();
    const receipt = managerPage.getByRole('dialog', { name: 'Recibo de inscripción', exact: true });
    const thermalCopies = receipt.getByRole('article');
    await thermalCopies.nth(1).waitFor();
    equal(await thermalCopies.count(), 2, 'Buyer and organizer each receive a ticket');
    for (const copy of await thermalCopies.all()) {
      await copy.getByText('Browser Corrected Participant', { exact: false }).waitFor();
      check((await copy.innerText()).includes(registration.folio_asignado), 'Both copies have the issued folio');
    }
    check((await receipt.innerText()).includes(registration.folio_asignado));
    check((await receipt.innerText()).includes('500.00'));
    // Opening/reopening the same receipt never invokes print or another payment.
    await receipt.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await managerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Recibo', exact: true }).click(); await receipt.waitFor();
    await receipt.getByRole('button', { name: 'Cerrar', exact: true }).click();
    equal((await db.query('select count(*)::integer as n from public.inscripciones where evento_id=$1', [race])).rows[0].n, 1);
    mkdirSync(join(root, '.verification'), { recursive: true });
    await managerPage.screenshot({ path: join(root, '.verification/operations-desktop.png'), fullPage: true });
    mark('cash custody incident review and stale data guard');
    const retainedAthlete = randomUUID();
    await db.query(`insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
      values($1,'Synthetic retained cash','Participant','8685550100','8685550101','M')`, [retainedAthlete]);
    const retainedOrder = await rpc(cashier.client,'actv_create_staff_order',{p_event_id:race,p_request_id:randomUUID(),
      p_channel:'cash',p_items:[{athlete_id:retainedAthlete,package:1}],p_relay:false});
    await rpc(cashier.client,'actv_prepare_cash_tender',{p_order_id:retainedOrder.order_id,p_shift_id:shift.id,p_received:55000});
    const preparedIncident = (await rpc(manager.client,'actv_cash_incident_desk',{})).orders.find(row => row.order_id === retainedOrder.order_id);
    check(Boolean(preparedIncident?.custody_revision),'Prepared cash has a custody revision');
    await rpc(manager.client,'actv_resolve_cash_tender_checked',{p_order_id:retainedOrder.order_id,p_resolution:'retained',p_expected_revision:preparedIncident.custody_revision,
      p_amount:50000,p_reason:'Synthetic physical count after change'});
    await managerPage.getByRole('button', { name: 'Caja y recuperación', exact: true }).click();
    const cashDesk = managerPage.locator('details').filter({ has: managerPage.getByText('Incidencias de efectivo y cierre de emergencia', { exact: true }) });
    await cashDesk.locator('summary').click();
    await cashDesk.getByRole('button', { name: 'Consultar incidencias y turnos', exact: true }).click();
    const shiftRow = cashDesk.getByRole('region', { name: 'Turnos abiertos', exact: true }).getByRole('listitem').filter({ hasText: shift.id });
    const closeByManager = shiftRow.getByRole('button', { name: 'Cierre por administración', exact: true });
    await closeByManager.waitFor();
    const retainedRow = cashDesk.getByRole('region', { name: 'Recepciones pendientes', exact: true }).getByRole('listitem').filter({ hasText: retainedOrder.order_id });
    await retainedRow.getByRole('button',{name:'Revisar recepción',exact:true}).click();
    const retainedDialog = managerPage.getByRole('dialog',{name:'Resolver recepción',exact:true});
    check(await retainedDialog.getByText('Pendiente por devolver',{exact:true}).isVisible(),'Manager sees remaining physical cash');
    await retainedDialog.getByRole('combobox',{name:'Resultado confirmado físicamente',exact:true}).selectOption('returned');
    equal(await retainedDialog.getByLabel('Importe físico devuelto o retenido (MXN)').inputValue(),'500.00');
    await retainedDialog.getByLabel('Motivo y evidencia física').fill('Synthetic physical return');
    await retainedDialog.getByRole('checkbox',{name:'Confirmo que verifiqué el resultado físico y que no se repetirá una entrega o cobro.',exact:true}).check();
    await retainedDialog.getByRole('button',{name:'Registrar resolución',exact:true}).click();
    await retainedDialog.waitFor({state:'hidden'});
    await retainedRow.waitFor({state:'hidden'});
    equal((await db.query("select state from actv_payments.cash_tender_intents where order_id=$1",[retainedOrder.order_id])).rows[0].state,'returned');
    await managerPage.setViewportSize({ width: 390, height: 844 });
    await closeByManager.click();
    const cashDialog = managerPage.getByRole('dialog', { name: 'Cierre auditado del turno', exact: true });
    await cashDialog.waitFor();
    check((await cashDialog.innerText()).includes(shift.id), 'Incident review must show the original shift reference');
    check(await cashDialog.getByRole('button', { name: 'Registrar resolución', exact: true }).isDisabled(), 'Physical confirmation is required');
    const cashBounds = await cashDialog.boundingBox();
    check(cashBounds && cashBounds.x >= 0 && cashBounds.x + cashBounds.width <= 391, 'Cash incident modal fits narrow viewport');
    await cashDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await cashDialog.waitFor({ state: 'hidden' });
    const cashDeskRpc = new URL('/rest/v1/rpc/actv_cash_incident_desk', apiUrl).href;
    const failCashDesk = route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({message: 'Synthetic unavailable'}) });
    await managerPage.route(cashDeskRpc, failCashDesk);
    const refreshCashDesk = cashDesk.getByRole('button', { name: 'Actualizar incidencias y turnos', exact: true });
    try {
      await refreshCashDesk.click();
      await cashDesk.getByRole('alert').filter({ hasText: 'Actualiza antes de resolver una incidencia' }).waitFor();
      check(await closeByManager.isDisabled(), 'Stale cash custody rows cannot be resolved');
    } finally { await managerPage.unroute(cashDeskRpc, failCashDesk); }
    await refreshCashDesk.click();
    await cashDesk.getByRole('alert').waitFor({ state: 'hidden' });
    await closeByManager.click();
    await cashDialog.waitFor();
    await cashDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    check((await db.query('select closed_at from actv_payments.shifts where id=$1', [shift.id])).rows[0].closed_at === null, 'Review and refresh never close the shift');
    await managerPage.setViewportSize({ width: 1440, height: 1080 });
    mark('community calendar flyer checklist');
    const flyerPrefix = 'Synthetic flyer checklist ' + randomUUID().slice(0, 8);
    const withoutFlyer = flyerPrefix + ' pendiente', withFlyer = flyerPrefix + ' adjunto';
    const initialFlyerPath = randomUUID() + '.png';
    const syntheticFlyer = readFileSync(join(root, 'public/icon-public.png'));
    equal((await manager.client.storage.from('calendar-flyers').upload(initialFlyerPath, syntheticFlyer, { contentType: 'image/png' })).error, null);
    await db.query(`insert into public.actv_community_events(name,event_date,published,flyer_path)
      values($1,current_date+2,false,null),($2,current_date+2,false,$3)`, [withoutFlyer, withFlyer, initialFlyerPath]);
    const calendarStation = managerPage.getByRole('button', { name: 'Calendario comunitario', exact: true });
    if (!await calendarStation.isVisible()) await adminSummary.click();
    await calendarStation.click();
    const editor = managerPage.getByRole('region', { name: 'Editor del calendario comunitario', exact: true });
    const calendarSearch = editor.getByRole('searchbox', { name: 'Buscar por carrera, organizador o fecha', exact: true });
    const flyerFilter = editor.getByRole('combobox', { name: 'Flyers', exact: true });
    const managerCalendar = await manager.client.from('actv_community_events')
      .select('*, actv_community_event_registration_options(event_id,position)').in('name',[withoutFlyer,withFlyer]);
    assert.equal(managerCalendar.error,null,'Manager must read the calendar and embedded registration options');
    equal(managerCalendar.data.length,2);
    check(managerCalendar.data.every(entry=>Array.isArray(entry.actv_community_event_registration_options)));
    const missingButton = editor.getByRole('button', { name: 'Editar ' + withoutFlyer, exact: true });
    const attachedButton = editor.getByRole('button', { name: 'Editar ' + withFlyer, exact: true });
    // The calendar station is lazy-loaded in the development browser. Wait
    // for the persisted fixtures before typing to avoid a hot-reload remount.
    try {
      await missingButton.waitFor(); await attachedButton.waitFor();
      await calendarSearch.fill(flyerPrefix);
      await editor.getByText('2 carreras', { exact: true }).waitFor();
      equal(await calendarSearch.inputValue(),flyerPrefix);
    } catch (failure) {
      console.warn('ACTV calendar state: '+JSON.stringify({
        retainsSearch:await calendarSearch.inputValue().then(value=>value===flyerPrefix,()=>false),
        editorError:await editor.getByRole('alert').count(),
        loading:await editor.getByText('Cargando calendario…',{exact:true}).count(),
        noMatches:await editor.getByText('No hay carreras que coincidan con la búsqueda.',{exact:true}).count(),
      }));
      await managerPage.screenshot({path:join(root,'.verification/operations-calendar-failure.png'),fullPage:true});
      throw failure;
    }
    // Observe the context before the first change, then wait for the rendered
    // filtered result. A repeated query need not emit a new network event.
    const observedFlyerFilters = new Set();
    const observeFlyerFilter = request => {
      const url = new URL(request.url());
      const endpoint = decodeURIComponent(url.pathname).replace(/\/+$/, '');
      if (request.method() === 'POST' && endpoint.endsWith('/rest/v1/rpc/actv_community_editor_page')) {
        observedFlyerFilters.add(request.postDataJSON().p_filter);
      }
    };
    managerPage.context().on('request', observeFlyerFilter);
    try {
    mark('community calendar missing flyer filter');
    await flyerFilter.selectOption('missing');
    await editor.getByText('1 carrera', { exact: true }).waitFor();
    await missingButton.waitFor(); await attachedButton.waitFor({ state: 'hidden' });
    equal(await attachedButton.count(), 0);
    equal(await calendarSearch.inputValue(), flyerPrefix);
    mark('community calendar attached flyer filter');
    await flyerFilter.selectOption('attached');
    await editor.getByText('1 carrera', { exact: true }).waitFor();
    await attachedButton.waitFor(); await missingButton.waitFor({ state: 'hidden' });
    equal(await missingButton.count(), 0);
    mark('community calendar missing flyer upload');
    await flyerFilter.selectOption('missing');
    await missingButton.click();
    const calendarForm = editor.getByRole('form', { name: 'Editar carrera del calendario', exact: true });
    await calendarForm.locator('input[name="flyer"]').setInputFiles({ name: 'synthetic-flyer.png', mimeType: 'image/png', buffer: syntheticFlyer });
    await calendarForm.getByRole('button', { name: 'Guardar carrera', exact: true }).click();
    await editor.getByText('Borrador guardado. Flyer guardado.', { exact: true }).waitFor();
    await editor.getByText('No hay carreras que coincidan con la búsqueda.', { exact: true }).waitFor();
    equal(await flyerFilter.inputValue(), 'missing'); equal(await calendarSearch.inputValue(), flyerPrefix);
    check((await db.query('select flyer_path is not null as attached from public.actv_community_events where name=$1', [withoutFlyer])).rows[0].attached);
    mark('community calendar uploaded flyer appears in attached filter');
    await flyerFilter.selectOption('attached');
    await editor.getByText('2 carreras', { exact: true }).waitFor();
    await missingButton.waitFor(); await attachedButton.waitFor();
    check(observedFlyerFilters.has('missing') && observedFlyerFilters.has('attached'), 'Calendar must request both server-side flyer filters');
    } catch (error) {
      console.warn('ACTV calendar filter observations: ' + JSON.stringify([...observedFlyerFilters]));
      throw error;
    } finally {
      managerPage.context().off('request', observeFlyerFilter);
    }
    mark('cashier authentication and access boundaries');
    const staffPage = await open(cashier, { width: 800, height: 1280 }, 'Browser Corrected Participant');
    equal(await staffPage.locator('[data-console-identity] strong').textContent(), 'Cajero');
    // The corrected snapshot must be visible after a real fresh browser login.
    await staffPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Corrected Participant' }).waitFor();
    await staffPage.getByRole('button', { name: 'Menú de operaciones', exact: true }).click();
    equal(await staffPage.getByRole('button', { name: 'Usuarios y asignaciones', exact: true }).count(), 0);
    equal(await staffPage.getByRole('button', { name: 'Conciliación financiera', exact: true }).count(), 0);
    await staffPage.getByRole('button', { name: 'Menú de operaciones', exact: true }).click();
    await staffPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Corrected Participant' }).getByRole('button').click();
    await staffPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true }).getByRole('button', { name: 'Detalle', exact: true }).click();
    const staffDetail = staffPage.getByRole('region', { name: 'Datos e historial de inscripción', exact: true });
    await staffDetail.getByText('Revisión 1 · Datos conservados al aceptar la orden', { exact: true }).waitFor();
    equal(await staffDetail.getByRole('button', { name: 'Corregir datos con motivo', exact: true }).count(), 0);
    mark('original cashier detail close');
    await staffPage.getByRole('button', { name: 'Volver al folio', exact: true }).click().catch(() => {
      throw new Error('ACTV operations browser phase failed: original cashier detail close');
    });
    async function chooseStaffStation(name) {
      const menu = staffPage.getByRole('button', { name: 'Menú de operaciones', exact: true });
      if (await menu.isVisible() && await menu.getAttribute('aria-expanded') === 'false') await menu.click();
      const station = staffPage.getByRole('button', { name, exact: true });
      if (!await station.isVisible() && name === 'Alta de atleta') await staffPage.locator('summary').filter({ hasText: 'Atletas y clubes' }).click();
      await station.click();
    }
    await chooseStaffStation('Caja y recuperación');
    const cashierStation = staffPage.getByRole('region', { name: 'Punto de venta', exact: true });
    await cashierStation.getByText('Turno abierto', { exact: true }).waitFor();
    mark('preserve Caja and athlete forms across stations');
    const cashierSearch = cashierStation.getByRole('searchbox', { name: 'Buscar y agregar participantes' });

    const intake = staffPage.getByLabel(/Nombre\(s\)/);
    // This browser runs the Next development server. Load the dynamic Alta
    // station once so its first compilation cannot refresh the test page.
    await chooseStaffStation('Alta de atleta');
    await intake.waitFor();
    await chooseStaffStation('Caja y recuperación');
    await staffPage.waitForLoadState('networkidle');
    await cashierSearch.fill('Browser later profile');
    await cashierStation.getByRole('list', { name: 'Resultados de participantes' }).waitFor();
    await chooseStaffStation('Alta de atleta');
    await intake.fill('Synthetic draft');
    mark('cashier and intake drafts survive a transient authority failure');
    await interruptAccess(staffPage, 'actv_operations_context', () => chooseStaffStation('Caja y recuperación'));
    equal(await cashierSearch.inputValue(), 'Browser later profile');
    await chooseStaffStation('Alta de atleta');
    equal(await intake.inputValue(), 'Synthetic draft');
    await chooseStaffStation('Caja y recuperación');
    await cashierSearch.fill('');
    mark('native quick-entry dialog releases the retry surface during same-race session revalidation');
    const recheckSession = () => staffPage.evaluate(() => { window.dispatchEvent(new Event('visibilitychange')); });
    await staffPage.bringToFront();
    const quickEntry = cashierStation.getByRole('button', { name: 'Nuevo atleta', exact: true });
    const quickDialog = staffPage.getByRole('dialog', { name: 'Registro rápido de atleta', exact: true });
    const quickName = quickDialog.getByLabel('Nombre', { exact: true });
    await quickEntry.click();
    await quickName.fill('Synthetic retained entry');
    await interruptAccess(staffPage, 'actv_operations_context', recheckSession, false, true);
    await quickDialog.waitFor({ state: 'hidden' });
    await quickEntry.click();
    equal(await quickName.inputValue(), 'Synthetic retained entry');
    await staffPage.setViewportSize({ width: 390, height: 844 });
    await quickDialog.getByText('Falta: apellido', { exact: true }).waitFor();
    const addAthlete = quickDialog.getByRole('button', { name: 'Guardar y agregar a la orden', exact: true });
    check(await addAthlete.isDisabled(), 'Registration still requires explicit agreement');
    const club = quickDialog.locator('details').filter({ hasText: 'Club o equipo (opcional)' });
    check(!(await club.evaluate(node => node.open)), 'Optional club starts collapsed');
    await quickDialog.getByLabel('Teléfono de emergencia', { exact: true }).focus();
    check(await addAthlete.evaluate(button => {
      const rect = button.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight && button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    }), 'Cashier keeps the quick registration action on screen');
    await staffPage.setViewportSize({ width: 800, height: 1280 });
    await quickDialog.getByRole('button', { name: 'Cerrar registro rápido' }).click();
    mark('quick entry separates the previous draft from the next athlete');
    await cashierSearch.fill('Bruno Prueba');
    await quickEntry.click();
    await quickDialog.getByRole('button', { name: 'Retomar', exact: true }).waitFor();
    await quickDialog.getByRole('button', { name: 'Empezar de cero', exact: true }).click();
    equal(await quickName.inputValue(), 'Bruno');
    equal(await quickDialog.getByLabel('Apellido', { exact: true }).inputValue(), 'Prueba');
    await quickDialog.getByRole('button', { name: 'Cerrar registro rápido' }).click();
    await db.query(`insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
      values($1,'Synthetic Cart','Participant','8685550177','8685550178','M')`, [randomUUID()]);
    await cashierSearch.fill('Synthetic Cart');
    await cashierStation.getByRole('list', { name: 'Resultados de participantes' }).getByRole('button', {name:/Synthetic Cart Participant/}).click();
    await staffPage.setViewportSize({ width: 390, height: 844 });
    await cashierStation.getByRole('button', { name: /^Ticket · 1/ }).click();
    await cashierSearch.waitFor({ state: 'hidden' });
    const terminal = cashierStation.getByRole('radio', { name: 'Tarjeta · terminal', exact: true });
    await terminal.press('Space');
    check(await terminal.isChecked(), 'Keyboard selection must enable terminal payment method');
    const removeParticipant = cashierStation.getByRole('button', { name: /^Quitar a Synthetic Cart/i });
    await removeParticipant.click();
    await cashierSearch.waitFor();
    equal((await db.query('select paused from actv_payments.sales_control')).rows[0].paused, false);
    const sellerPermissions = await rpc(cashier.client, 'actv_operations_roster', { p_event_id: race });
    equal([sellerPermissions.can_sell, sellerPermissions.can_issue_kit], [true, false]);
    const activeCheckout = cashierStation.getByRole('region', { name: 'Cobro y emisión de folios', exact: true });
    const recoveredReceipt = staffPage.getByRole('dialog', { name: 'Recibo de inscripción', exact: true });
    for (const [width, height, name, phone] of [[390, 844, 'Synthetic Mobile', '8685550181'], [1440, 900, 'Synthetic Desktop', '8685550182']]) {
      mark(`assigned cashier cash sale and change at ${width}px`);
      await staffPage.setViewportSize({ width, height });
      const participant = randomUUID();
      await db.query(`insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
        values($1,$2,'Participant',$3,'8685550183','M')`, [participant, name, phone]);
      await cashierSearch.fill(name);
      await cashierStation.getByRole('list', { name: 'Resultados de participantes' })
        .getByRole('button', { name: new RegExp(name + ' Participant') }).click();
      if (width === 390) await cashierStation.getByRole('button', { name: /^Ticket · 1/ }).click();
      await activeCheckout.getByRole('radio', { name: 'Efectivo' }).check();
      await activeCheckout.getByRole('button', { name: 'Cobrar en efectivo', exact: true }).click();
      await activeCheckout.getByRole('region', { name: 'Datos aceptados de la orden' }).getByText(name + ' Participant').waitFor();
      const payment = activeCheckout.getByLabel('Efectivo a recibir (MXN)', { exact: true });
      const prepareCash = activeCheckout.getByRole('button', { name: /^Confirmar datos y preparar/ });
      await payment.fill('450');
      await activeCheckout.getByText(/Faltan.*50\.00/).waitFor();
      check(await prepareCash.isDisabled(), 'Short payment cannot be prepared');
      await activeCheckout.getByRole('button', { name: 'Pago exacto', exact: true }).click();
      equal(await payment.inputValue(), '500.00');
      await payment.fill('600');
      await activeCheckout.getByText(/Cambio a entregar.*100\.00/).waitFor();
      await payment.fill('1000');
      const change = activeCheckout.getByText(/Cambio a entregar.*500\.00/);
      await change.waitFor();
      const bounds = await prepareCash.boundingBox();
      check(bounds && bounds.y >= 0 && bounds.y + bounds.height <= height, 'Change must leave the entire action on screen');
      await staffPage.screenshot({ path: join(root, '.verification/caja-' + width + '-importe.png') });
      await prepareCash.click();
      const confirmCash = activeCheckout.getByRole('button', { name: 'Confirmar efectivo recibido', exact: true });
      await confirmCash.waitFor();
      check(await change.isVisible(), 'Prepared collection preserves the change');
      await staffPage.screenshot({ path: join(root, '.verification/cashier-change-' + width + '.png'), fullPage: true });
      mark('bill exchange before receiving cash ' + width);
      await activeCheckout.getByRole('button',{name:'Cambiar billete',exact:true}).click();
      await payment.fill('600');
      const updateBill = activeCheckout.getByRole('button',{name:'Actualizar importe',exact:true});
      check(await updateBill.isDisabled(), 'Require staff to attest no money has been received');
      await activeCheckout.getByRole('checkbox',{name:/Aún no recibí/}).check();
      await payment.fill('450');
      check(await updateBill.isDisabled(), 'Short replacement blocked');
      await payment.fill('600');
      await updateBill.click();
      await confirmCash.waitFor();
      await activeCheckout.getByText(/Cambio a entregar.*100\.00/).waitFor();
      await staffPage.screenshot({ path: join(root, '.verification/caja-' + width + '-billete.png') });
      await confirmCash.click();
      await activeCheckout.getByText('Pago confirmado · folios emitidos', { exact: true }).waitFor();
      await activeCheckout.getByText(/Cambio a entregar.*100\.00/).waitFor();
      equal(await activeCheckout.getByRole('button',{name:'Cambiar billete'}).count(),0);
      await staffPage.screenshot({ path: join(root, '.verification/caja-' + width + '-pagado.png') });
      const sold = await db.query(`select c.amount::int, c.tendered::int, c.live_mode, r.folio_asignado
        from actv_payments.captures c join actv_payments.items i on i.order_id=c.order_id
        join public.inscripciones r on r.actv_order_item_id=i.id
        where c.shift_id=$1 and r.evento_id=$2 and r.atleta_id=$3`, [shift.id, race, participant]);
      equal(sold.rowCount, 1);
      const sale = sold.rows[0];
      equal([sale.amount, sale.tendered, sale.live_mode], [50000, 60000, false]);
      check(sale.folio_asignado, 'Cash sale issued a folio');
      await activeCheckout.getByRole('button', { name: 'Ver recibo', exact: true }).click();
      await recoveredReceipt.waitFor();
      check((await recoveredReceipt.innerText()).includes(sale.folio_asignado), 'Cash receipt matches the paid folio');
      await recoveredReceipt.getByRole('button', { name: 'Cerrar', exact: true }).click();
      await activeCheckout.getByRole('button',{name:'Nueva venta',exact:true}).click();
      await cashierSearch.waitFor();
      mark(`cashier sale lookup at ${width}px`);
      const lookupToggle = cashierStation.getByRole('button', { name: 'Buscar venta', exact: true });
      await lookupToggle.click();
      const query = cashierStation.getByLabel('Folio, orden, nombre o teléfono', { exact: true });
      const hits = cashierStation.getByRole('list', { name: 'Ventas por folio' });
      for (const term of [name, phone, sale.folio_asignado]) {
        await query.fill(term);
        await cashierStation.getByRole('button', { name: 'Buscar', exact: true }).click();
        await hits.getByText(name + ' Participant', { exact: true }).waitFor();
      }
      await hits.getByRole('button', { name: 'Ver pago y reimprimir' }).click();
      await recoveredReceipt.waitFor();
      check((await recoveredReceipt.innerText()).includes(sale.folio_asignado), 'Lookup found the same receipt');
      await recoveredReceipt.getByRole('button', { name: 'Cerrar', exact: true }).click();
      await lookupToggle.click();
    }
    await cashierStation.getByRole('button', { name: 'Buscar venta', exact: true }).click();
    await cashierStation.getByLabel('Folio, orden, nombre o teléfono', { exact: true }).fill(order.order_id);
    await cashierStation.getByRole('button', { name: 'Recuperar por identificador', exact: true }).click();
    await activeCheckout.getByText('Pago confirmado · folios emitidos', { exact: true }).waitFor();
    await activeCheckout.getByRole('button', { name: 'Ver recibo', exact: true }).click();
    check((await recoveredReceipt.innerText()).includes(registration.folio_asignado));
    mark('receipt portal releases the pointer and hides protected receipt data on failed race refresh');
    await interruptAccess(staffPage, 'actv_operations_event', recheckSession);
    await recoveredReceipt.waitFor({ state: 'hidden' });
    equal((await db.query('select count(*)::integer as n from actv_payments.captures where order_id=$1', [order.order_id])).rows[0].n, 1);
    mark('assigned cashier needs an explicit kit grant in the current session');
    const grant = { p_user: cashier.id, p_event: race, p_allowed: true };
    const kitAccess = async () => (await rpc(cashier.client,'actv_operations_roster',{ p_event_id: race })).can_issue_kit;
    equal(await kitAccess(), false);
    equal(await rpc(manager.client,'actv_set_kit_access',grant), true);
    await chooseStaffStation('Entrega de kits');
    await staffPage.getByRole('searchbox', { name: 'Folio, nombre o teléfono para entrega de kit' }).fill(registration.folio_asignado);
    const deliverKit = staffPage.getByRole('button', { name: 'Entregar Kit', exact: true });
    await deliverKit.waitFor();
    equal(await staffPage.getByRole('button', { name: 'Lista de kits pendientes', exact: true }).count(), 0);
    await deliverKit.click();
    const kitDialog = staffPage.getByRole('dialog', { name: 'Entrega de kit', exact: true });
    const photo = kitDialog.getByRole('button', { name: 'Tomar foto', exact: true });
    await photo.focus();
    const chooser = staffPage.waitForEvent('filechooser');
    await photo.press('Enter');
    await (await chooser).setFiles([]);
    await photo.press('Escape');
    await kitDialog.waitFor({ state: 'hidden' });
    equal(await rpc(manager.client,'actv_set_kit_access',{ ...grant,p_allowed:false }), false);
    equal(await kitAccess(), false);
    await staffPage.getByRole('button', { name: 'Folios y asistencia', exact: true }).click();
    await staffPage.getByRole('searchbox', { name: 'Folio o participante' }).fill(registration.folio_asignado);
    await staffPage.getByRole('list', { name: 'Inscripciones encontradas' }).getByRole('listitem').filter({ hasText: 'Browser Corrected Participant' }).waitFor();
    await staffPage.screenshot({ path: join(root, '.verification/operations-tablet.png'), fullPage: true });
    mark('staff race list and report navigation');
    await staffPage.setViewportSize({ width: 1440, height: 900 });
    const staffRaces = staffPage.getByRole('button', { name: 'Carreras', exact: true });
    await staffRaces.click();
    const assignedRace = staffPage.locator('[data-console-race-list] > li').filter({ hasText: raceName });
    const raceFolios = assignedRace.getByRole('button', { name: 'Folios', exact: true });
    await raceFolios.waitFor();
    await staffPage.getByText('Consultando carreras…', { exact: true }).waitFor({ state: 'hidden' });
    check(await raceFolios.isEnabled(), 'Assigned race loaded and is ready');
    await staffRaces.click();
    check(await raceFolios.isEnabled(), 'Returning to the active Carreras section must not get stuck loading');
    await raceFolios.click();
    await staffPage.getByRole('searchbox', { name: 'Folio o participante' }).waitFor();
    await staffPage.getByRole('button', { name: 'Reportes', exact: true }).click();
    const report = staffPage.getByRole('region', { name: 'Reporte de inscripciones' });
    await report.getByRole('table', { name: 'Resultados del reporte de inscripciones' }).waitFor();
    await report.getByRole('button', { name: 'Browser Corrected Participant', exact: true }).waitFor();
    equal(await report.getByRole('button', { name: 'Exportar CSV', exact: true }).count(), 0);
    await staffPage.getByRole('button', { name: 'Folios y asistencia', exact: true }).click();
    await staffPage.getByRole('searchbox', { name: 'Folio o participante' }).waitFor();
    mark('assigned cashier directory search only');
    for (const [view, field] of [['atletas','Buscar atleta en el padrón'],['clubes','Buscar club o responsable']]) {
      await staffPage.goto(appOrigin + '/operaciones?evento=' + race + '&vista=' + view);
      await staffPage.getByLabel(field, { exact: true }).waitFor();
      equal(await staffPage.getByRole('button', { name: 'Exportar CSV', exact: true }).count(), 0);
      equal(await staffPage.locator('summary').filter({ hasText: 'Exportar directorio' }).count(), 0);
    }
    await staffPage.goto(appOrigin + '/operaciones?evento=' + race);
    await staffPage.getByRole('searchbox', { name: 'Folio o participante' }).waitFor();
    mark('manager report export');
    await managerPage.goto(appOrigin + '/pdv/reportes?evento=' + race);
    const managerReport = managerPage.getByRole('region', { name: 'Reporte de inscripciones' });
    await managerReport.getByRole('button', { name: 'Browser Corrected Participant', exact: true }).waitFor();
    await managerReport.locator('summary').filter({ hasText: 'Descargar' }).click();
    const exportDownload = managerPage.waitForEvent('download');
    await managerReport.getByRole('button', { name: 'Exportar CSV', exact: true }).click();
    const downloadedReport = await exportDownload;
    try {
      check(downloadedReport.suggestedFilename().endsWith('.csv'), 'Manager can export actual roster in CSV');
      const csv = readFileSync(await downloadedReport.path(), 'utf8');
      check(csv.includes(registration.folio_asignado) && csv.includes('Browser Corrected') && csv.includes('Participant'), 'Export contains the original folio and corrected snapshot');
    } finally { await downloadedReport.delete(); }
    mark('manager pending kit list');
    await managerPage.goto(appOrigin + '/pdv/kits?evento=' + race);
    const pendingKit = managerPage.getByRole('button', { name: 'Lista de kits pendientes', exact: true });
    await pendingKit.waitFor();
    const exceptions = managerPage.getByRole('button', { name: 'Entrega excepcional', exact: true });
    await managerPage.getByRole('button', { name: 'Entregar Kit', exact: true }).first().waitFor();
    equal(await exceptions.count(), 0, 'Exceptional delivery stays out of normal kit handover');
    const moreKit = managerPage.getByRole('button', {name: 'Entregar Kit', exact: true}).first()
      .locator('..').locator('details > summary').filter({ hasText: 'Más opciones' });
    await moreKit.click();
    await exceptions.waitFor();
    await moreKit.click();
    await exceptions.waitFor({ state: 'hidden' });
    await managerPage.getByRole('button', { name: 'Preparar por talla' }).click();
    const sizes = managerPage.getByRole('dialog', { name: 'Kits pendientes por talla' });
    await sizes.getByRole('row').filter({ has: managerPage.getByRole('cell', { name: /^(M|XL)$/ }) }).first().waitFor();
    await sizes.getByRole('button', { name: 'Cerrar conteo' }).click();
    const kitDownload = managerPage.waitForEvent('download');
    await pendingKit.click();
    const downloadedKit = await kitDownload;
    try {
      const csv = readFileSync(await downloadedKit.path(), 'utf8');
      check(downloadedKit.suggestedFilename().startsWith('Kits_Pendientes_ACTV_'), 'Kit download has the pending-list filename');
      check(csv.includes('"Entrega autorizada"') && csv.includes('"Fecha de consulta UTC"'), 'Kit export declares custody authorization and snapshot time');
      const paidKitRow = csv.split('\n').find(row => row.startsWith('"' + registration.folio_asignado + '",'));
      check(paidKitRow?.includes('"Autorizada"'), 'Paid folio remains authorized for pending kit pickup');
      check(!csv.includes('"Teléfono"') && !csv.includes('"Evidencia privada"'), 'Kit export omits private contact and evidence');
    } finally { await downloadedKit.delete(); }
    mark('manager bulk directory permissions');
    await managerPage.goto(appOrigin + '/pdv/atletas');
    await managerPage.getByRole('button', { name: 'Exportar CSV', exact: true }).waitFor();
    await managerPage.goto(appOrigin + '/pdv/clubes');
    await managerPage.locator('summary').filter({ hasText: 'Exportar directorio' }).waitFor();
    mark('manager prior quote-related creation recovery');
    await managerPage.goto(appOrigin + '/pdv/cotizaciones');
    await managerPage.getByRole('heading', { name: 'Cotizaciones', exact: true }).waitFor();
    const savedClientId = randomUUID(), unknownServiceId = randomUUID();
    await db.query('insert into public.clientes(id,nombre_completo) values($1,$2)', [savedClientId,'Synthetic saved quote client']);
    const savedClient = await manager.client.from('clientes').select('id').eq('id', savedClientId).single();
    equal(savedClient.error, null);
    equal(savedClient.data.id, savedClientId);
    const clientAttemptKey = 'actv-staff-create:' + manager.id + ':clientes';
    const serviceAttemptKey = 'actv-staff-create:' + manager.id + ':servicios';
    await managerPage.evaluate(({clientKey,serviceKey,clientId,serviceId,actor}) => {
      sessionStorage.setItem(clientKey, JSON.stringify({id:clientId, fingerprint:'a'.repeat(64), actor}));
      sessionStorage.setItem(serviceKey, JSON.stringify({id:serviceId, fingerprint:'b'.repeat(64), actor}));
    }, {clientKey:clientAttemptKey,serviceKey:serviceAttemptKey,clientId:savedClientId,serviceId:unknownServiceId,actor:manager.id});
    await managerPage.reload();
    const queryPrior = managerPage.getByRole('button',{name:'Consultar guardados pendientes',exact:true});
    await queryPrior.waitFor();
    check((await managerPage.evaluate(key=>sessionStorage.getItem(key), clientAttemptKey))?.includes(savedClientId), 'Saved attempt stays available until the operator checks it');
    await queryPrior.click();
    await managerPage.getByText('Se confirmó un guardado anterior.', { exact: false }).waitFor();
    equal(await managerPage.evaluate(key=>sessionStorage.getItem(key), clientAttemptKey),null);
    await queryPrior.waitFor();
    check((await managerPage.evaluate(key=>sessionStorage.getItem(key),serviceAttemptKey))?.includes(unknownServiceId), 'Unknown creation keeps its original retry identity');
    await managerPage.evaluate(key=>sessionStorage.removeItem(key), serviceAttemptKey);
    mark('manager financial workspace navigation');
    const financePage = await managerPage.context().newPage();
    let financeWorkspace;
    try {
      // The owned integration stack intentionally excludes Edge Runtime. Bridge
      // the three read-only finance calls to their real local database RPCs,
      // verifying the browser's actual Auth identity before each call.
      const financeRequests = new Set();
      let failInitialFinanceRead = true;
      await financePage.route(apiUrl + '/functions/v1/actv-admin-payments', async route => {
        const request = route.request();
        const headers = { 'access-control-allow-origin': appOrigin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        try {
          assert.equal(request.method(), 'POST');
          const authorization = request.headers().authorization;
          assert(authorization?.startsWith('Bearer '));
          const identity = await admin.auth.getUser(authorization.slice(7));
          assert.equal(identity.data.user?.id, manager.id);
          const input = request.postDataJSON();
          const base = { p_operator: manager.id, p_live_mode: false, p_offset: input.offset ?? 0 };
          let result;
          if (input.action === 'find') {
            assert.equal(input.eventId, race);
            if (failInitialFinanceRead) {
              failInitialFinanceRead = false;
              return route.fulfill({ status: 503, headers, json: {code: 'synthetic_initial_unavailable'} });
            }
            result = await rpc(admin, 'actv_find_admin_payment', { ...base, p_reference: null, p_order: null, p_event: race, p_state: input.state || null });
          } else if (input.action === 'outflows') {
            result = await rpc(admin, 'actv_list_admin_outflows', { ...base, p_from: input.from, p_to: input.to });
          } else if (input.action === 'list') {
            result = await rpc(admin, 'actv_list_admin_payments', { ...base, p_from: input.from, p_to: input.to, p_channel: input.channel || null, p_state: input.state || null, p_search: input.search || '' });
          } else throw new Error('Unexpected finance browser action');
          financeRequests.add(input.action);
          return route.fulfill({ status: 200, headers, json: { ...result, liveMode: false } });
        } catch {
          return route.fulfill({ status: 400, headers, json: { code: 'synthetic_finance_contract' } });
        }
      });
      financePage.setDefaultTimeout(20000);
      await financePage.goto(appOrigin + '/pdv/finanzas?evento=' + encodeURIComponent(race) + '&volver=reportes#incidencias', { waitUntil: 'domcontentloaded' });
      await financePage.getByRole('alert').first().waitFor();
      await financePage.getByRole('button', { name: 'Volver a consultar incidencias', exact: true }).click();
      await financePage.getByRole('button', { name: 'Actualizar', exact: true }).waitFor();
      financeWorkspace = await verifyFinanceWorkspaceBrowser({ db, page: financePage, appOrigin, race, cashierContext: staffPage.context() });
      financeWorkspace.initialFailureRecovery = true;
      check(financeRequests.has('find') && financeRequests.has('outflows'), 'Finance workspace used the authorized local database contracts');
      financeWorkspace.readOnlyEdgeBridge = true;
    } finally { await financePage.close(); }
    mark('organizer participant-data access boundaries');
    const organizerPage = await open(organizer, { width: 1280, height: 900 }, 'Browser Corrected Participant');
    equal(await organizerPage.locator('[data-console-identity] strong').textContent(), 'Organizador');
    await organizerPage.getByRole('button', { name: /Browser Corrected Participant/ }).click();
    const organizerSelection = organizerPage.getByRole('region', { name: 'Inscripción seleccionada', exact: true });
    await organizerSelection.getByText('Paquete', { exact: true }).waitFor();
    await organizerSelection.getByText('Talla de playera', { exact: true }).waitFor();
    equal(await organizerSelection.getByText('Acceso', { exact: true }).count(), 0);
    equal(await organizerSelection.getByText('Kit', { exact: true }).count(), 0);
    equal(await organizerSelection.getByText('Teléfono', { exact: true }).count(), 0);
    equal(await organizerSelection.getByRole('button', { name: 'Detalle', exact: true }).count(), 0);
    equal(await organizerPage.getByRole('button', { name: 'Caja y recuperación', exact: true }).count(), 0);
    equal(await organizerPage.getByRole('button', { name: 'Entrega de kits', exact: true }).count(), 0);
    equal(await organizerPage.getByRole('button', { name: 'Recibo', exact: true }).count(), 0);
    equal(await organizerPage.getByRole('button', { name: 'Clubes', exact: true }).count(), 0);
    await organizerPage.locator('summary').filter({ hasText: 'Administrar carrera' }).click();
    check(await organizerPage.getByRole('button', { name: 'Configuración', exact: true }).isVisible());
    mark('organizer workspace navigation');
    await verifyOrganizerWorkspaceBrowser({ page: organizerPage, appOrigin, race, raceName });
    mark('organizer draft acknowledgment recovery');
    const organizerDraftRecovery = await verifyOrganizerDraftRecovery({ page: organizerPage, appOrigin, apiUrl, db, userId: organizer.id });
    mark('linking helper start');
    const linking = await verifyLinkingBrowser({ managerPage, browser, appOrigin, apiUrl, manager, recipient, db, rpc });
    mark('cashier access revocation');
    await db.query('update actv_payments.staff set active=false where user_id=$1', [cashier.id]);
    await staffPage.reload({ waitUntil: 'domcontentloaded' });
    await staffPage.getByRole('button', { name: 'Cerrar sesión', exact: true }).waitFor();
    await staffPage.getByText('Tu cuenta no tiene acceso a esta carrera.', { exact: false }).waitFor();
    equal(await staffPage.getByRole('button', { name: 'Detalle', exact: true }).count(), 0);
    for (const isolated of contexts) await isolated.close();
    equal(externalProviderRequests, 0, 'Browser workflows must never contact payment or external providers');
    equal(blockedExternal, 0, 'Browser workflows must not attempt any off-origin requests');
    check(browserRequests > 10, 'Browser workflows must exercise the owned app/API requests');
    await browser.close(); browser = null;
    mark('cross-browser keyboard and accessible names');
    const browserAccessibility = await verifyBrowserAccessibility({ appOrigin, apiUrl });
    await stopOwnedServer(server); server = null;
    restoreNextEnv();
    if (productionBuild !== null) equal(readFileSync(buildFile, 'utf8'), productionBuild);
    equal(readFileSync(join(root, 'tsconfig.json'), 'utf8'), rootTypeScriptConfig);
    return { assertions, linking, checkoutReconnect, authRecovery, organizerDraftRecovery, financeWorkspace, routeProgress, publicDiscovery, browserVersion, browserAccessibility, actualBrowserAuthAndPostgrest: true, isolatedTemporaryBrowserContexts: true, publicRoutesWarmedAnonymously: true,
      managerCorrectionAndReceipt: true, staffAndOrganizerBoundaries: true, activeRevocation: true,
      externalRequests: blockedExternal, externalProviderRequests, fontMode: 'synthetic_local_system_fallback',
      screenshots: ['operations-desktop.png', 'operations-tablet.png', 'cashier-change-390.png', 'cashier-change-1440.png'].map(path => ({ path,
        sha256: createHash('sha256').update(readFileSync(join(root, '.verification', path))).digest('hex') })),
      productionBuildPreserved: productionBuild === null ? null : true,
      rootTypeScriptConfigPreserved: true,
      nextEnvPreserved: true,
      physicalDeviceQualified: false, productionQualified: false };
  } finally {
    const cleanupFailures = [];
    const cleanup = async action => { try { await action(); } catch { cleanupFailures.push('owned_resource_cleanup_failed'); } };
    await cleanup(async () => { if (browser) await browser.close(); });
    await cleanup(() => stopOwnedServer(server));
    await cleanup(restoreNextEnv);
    await cleanup(async () => { if (staffIds.length) await db.query('delete from actv_payments.staff where user_id=any($1::uuid[])', [staffIds]); });
    await cleanup(() => {
      const actual = realpathSync(temporary), boundary = relative(temporaryRoot, actual);
      assert(boundary && boundary !== '..' && !boundary.startsWith('..' + sep) && !boundary.includes(sep));
      assert.equal(readFileSync(join(actual, '.owned'), 'utf8'), marker);
      rmSync(actual, { recursive: true, maxRetries: 4, retryDelay: 250 });
    });
    await cleanup(() => {
      const actualBuild = realpathSync(browserBuildRoot);
      assert.equal(dirname(actualBuild), realpathSync(join(root, '.next')));
      assert.equal(readFileSync(join(actualBuild, '.owned'), 'utf8'), marker);
      rmSync(actualBuild, { recursive: true, maxRetries: 4, retryDelay: 250 });
    });
    assert.equal(cleanupFailures.length, 0, 'Browser staging must remove all owned resources');
  }
}
