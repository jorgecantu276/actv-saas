import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { accountReturnPath, passwordRecoveryPath } from '../../shared/auth/auth-recovery-path.ts';

const appOrigin = 'http://127.0.0.1:3000';

function ownedOrigin(value) {
  const url = new URL(value);
  assert(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port &&
    !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
    'Auth email verification requires an owned loopback endpoint');
  return url.origin;
}

async function mailboxJson(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  assert(response.ok, 'Local SMTP sink API is unavailable');
  return response.json();
}

async function messagesFor(mailOrigin, address) {
  const search = new URL('/api/v1/search', mailOrigin);
  search.searchParams.set('query', 'to:"' + address + '"');
  const result = await mailboxJson(search);
  assert(Object.hasOwn(result, 'messages'), 'Invalid local SMTP sink search response');
  const messages = result.messages ?? [];
  assert(Array.isArray(messages), 'Invalid local SMTP sink message list');
  return messages;
}

async function findVerificationLink({ mailOrigin, apiOrigin, email, previousIds, callback, expectedTypes }) {
  let message;
  for (let attempt = 0; attempt < 40; attempt++) {
    const fresh = (await messagesFor(mailOrigin, email)).filter(row => !previousIds.has(row.ID));
    if (fresh.length > 0) {
      assert.equal(fresh.length, 1, 'An Auth request must deliver a single new message');
      const summary = fresh[0];
      assert(typeof summary.ID === 'string' && summary.ID.length > 0, 'Missing captured message identifier');
      message = await mailboxJson(new URL('/api/v1/message/' + encodeURIComponent(summary.ID), mailOrigin));
      break;
    }
    await delay(250);
  }
  assert(message, 'No synthetic Auth email arrived at the local SMTP sink');
  assert(Array.isArray(message.To) && message.To.length === 1 &&
    message.To[0].Address.toLowerCase() === email && (message.Cc?.length ?? 0) === 0 &&
    (message.Bcc?.length ?? 0) === 0, 'Auth email recipient scope differs from the requested identity');

  const candidates = [...(message.HTML ?? '').matchAll(/href=["']([^"']+)["']/gi)]
    .map(match => {
      try { return new URL(match[1].replaceAll('&amp;', '&')); } catch { return null; }
    })
    .filter(url => url?.pathname === '/auth/v1/verify');
  assert.equal(candidates.length, 1, 'Expected one Auth verification link in the captured email');
  const link = candidates[0];
  const api = new URL(apiOrigin);
  assert(link.protocol === api.protocol && ['127.0.0.1', 'localhost'].includes(link.hostname) &&
    link.port === api.port && !link.username && !link.password && !link.hash,
    'Verification link must stay within the owned Auth endpoint');
  assert(link.searchParams.has('token') && expectedTypes.includes(link.searchParams.get('type')),
    'Verification link type does not match the Auth request');
  assert(link.searchParams.get('redirect_to') === callback, 'Verification link must preserve the ACTV return path');

  // Follow only the local GoTrue token endpoint. Never navigate or emit the
  // raw callback URL or its short-lived credentials.
  return new URL(link.pathname + link.search, apiOrigin);
}

async function verifyLink(options) {
  const tokenEndpoint = await findVerificationLink(options);
  const { callback } = options;
  const response = await fetch(tokenEndpoint, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  assert([302,303].includes(response.status), 'Owned Auth verification must redirect');
  const location = response.headers.get('location');
  assert(location, 'Owned Auth verification omitted its callback');
  const redirect = new URL(location);
  assert(redirect.origin + redirect.pathname + redirect.search === callback,
    'Auth callback changed the ACTV origin, path or recovery query');
  const credentials = new URLSearchParams(redirect.hash.slice(1));
  assert(credentials.has('access_token') && credentials.has('refresh_token') && !credentials.has('error_code'),
    'Verified email link must establish a session');
  if (options.expectedTypes.includes('recovery')) assert.equal(credentials.get('type'), 'recovery');
  return { credentials, tokenEndpoint };
}

async function authenticate(client, credentials, expectedId, expectedEmail) {
  const session = await client.auth.setSession({
    access_token: credentials.get('access_token'), refresh_token: credentials.get('refresh_token'),
  });
  assert(!session.error && session.data.session, 'Verified email session is invalid');
  const { data, error } = await client.auth.getUser();
  assert(!error && data.user?.id === expectedId && data.user.email === expectedEmail,
    'Email link must authenticate only its intended identity');
  assert(data.user.email_confirmed_at, 'Verified identity must be email-confirmed');
}

export async function verifyAuthMailContracts(context, retained) {
  const apiOrigin = ownedOrigin(context.apiUrl);
  const mailOrigin = ownedOrigin(context.mailUrl);
  assert.notEqual(apiOrigin, mailOrigin, 'Mail sink and Auth must have distinct owned ports');
  const options = { auth: { persistSession: false, autoRefreshToken: false, flowType: 'implicit' } };
  const visitor = () => createClient(apiOrigin, context.anonKey, options);
  const admin = createClient(apiOrigin, context.serviceKey, options);
  const callback = appOrigin + '/mi-actv?pedidos=1';
  const newMail = tag => 'mail-pilot-' + tag + '-' + randomUUID() + '@example.invalid';
  const missingEmail = newMail('absent');
  const runnerEmail = newMail('runner');
  const recoveryEmail = newMail('recovery');
  const password = 'Synthetic-Original-Aa1!-' + randomUUID();
  const replacement = 'Synthetic-Recovered-Aa1!-' + randomUUID();

  // The preceding capture contract explicitly enrolled this synthetic database.
  const capture = await visitor().rpc('actv_public_capture_status');
  assert(!capture.error && capture.data?.sandbox_enabled === true && capture.data.allowed === true,
    'Auth mail contract requires an enrolled isolated synthetic database');

  const gone = await visitor().auth.signInWithOtp({
    email: missingEmail, options: { shouldCreateUser: false, emailRedirectTo: callback },
  });
  assert(!gone.data?.session && !gone.data?.user, 'Login for an absent address established a session');
  await delay(1200);
  assert.equal((await context.db.query('select count(*)::int as count from auth.users where email=$1', [missingEmail])).rows[0].count, 0);
  assert.equal((await messagesFor(mailOrigin, missingEmail)).length, 0, 'Login for an absent address sent an email');

  const signup = await visitor().auth.signInWithOtp({
    email: runnerEmail, options: { shouldCreateUser: true, emailRedirectTo: callback },
  });
  assert(!signup.error && !signup.data.session, 'Account creation must require the email link');
  const pending = await context.db.query('select id,email_confirmed_at from auth.users where email=$1', [runnerEmail]);
  assert.equal(pending.rowCount, 1, 'Signup must create exactly one pending identity');
  assert.equal(pending.rows[0].email_confirmed_at, null, 'Signup confirmed email before link verification');

  const confirmation = await verifyLink({ mailOrigin, apiOrigin, email: runnerEmail, previousIds: new Set(),
    callback, expectedTypes: ['signup','magiclink'] });
  await authenticate(visitor(), confirmation.credentials, pending.rows[0].id, runnerEmail);

  const replay = await fetch(confirmation.tokenEndpoint, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
  const replayLocation = replay.headers.get('location');
  if (replayLocation) {
    const replayURL = new URL(replayLocation);
    assert(!new URLSearchParams(replayURL.hash.slice(1)).has('access_token') && !replayURL.searchParams.has('access_token'),
      'Consumed email link issued another session');
  } else assert(replay.status >= 400, 'Consumed link did not return an error');

  // Real GoTrue email rate limit is configured to one second for this fixture.
  await delay(1200);
  const previous = new Set((await messagesFor(mailOrigin, runnerEmail)).map(row => row.ID));
  const login = await visitor().auth.signInWithOtp({
    email: runnerEmail, options: { shouldCreateUser: false, emailRedirectTo: callback },
  });
  assert(!login.error && !login.data.session, 'Existing login did not request an email');
  const access = await verifyLink({ mailOrigin, apiOrigin, email: runnerEmail, previousIds: previous,
    callback, expectedTypes: ['magiclink'] });
  await authenticate(visitor(), access.credentials, pending.rows[0].id, runnerEmail);
  const existing = await context.db.query('select id from auth.users where email=$1', [runnerEmail]);
  assert.equal(existing.rowCount, 1);
  assert.equal(existing.rows[0].id, pending.rows[0].id, 'Login created or substituted an existing identity');

  // Manager provisioning reserves the identity with an unknown password and
  // requires its holder to verify their mailbox before operational activation.
  const staffEmail = newMail('unconfirmed-staff');
  const staffCallback = appOrigin + '/operaciones';
  const staffAccount = await admin.auth.admin.createUser({
    email: staffEmail, password: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
    email_confirm: false, app_metadata: { actv_staff_identity: true },
    user_metadata: { nombre_completo: 'Synthetic pending staff', telefono: '8685550100' },
  });
  assert(!staffAccount.error && staffAccount.data.user?.id, 'Reserved staff identity creation failed');
  const staffId = staffAccount.data.user.id;
  const managerEmail = newMail('staff-enrollment-manager');
  const managerPassword = 'Synthetic-Staff-Manager-Aa1!-' + randomUUID();
  const enrolledManager = await admin.auth.admin.createUser({
    email: managerEmail, password: managerPassword, email_confirm: true,
  });
  assert(!enrolledManager.error && enrolledManager.data.user?.id);
  const managerId = enrolledManager.data.user.id;
  // Independent synthetic bootstrap. The retained manager intentionally has
  // no authority until the later staff lifecycle contract exercises adoption.
  await context.db.query("insert into actv_payments.staff(user_id,role,all_events) values($1,'manager',true)", [managerId]);
  const manager = visitor();
  const managerLogin = await manager.auth.signInWithPassword({ email: managerEmail, password: managerPassword });
  assert(!managerLogin.error, 'Staff activation manager session required');
  const managerContext = await manager.rpc('actv_operations_context');
  assert(!managerContext.error && managerContext.data.manager && managerContext.data.staff_label === 'Administrador',
    'Unconfirmed staff denial must be tested by an authorized manager');
  const staffAccess = { p_user: staffId, p_name: 'Synthetic pending staff', p_phone: '8685550100',
    p_role: 'Cajero', p_events: [retained.race], p_active: true };
  const denied = await manager.rpc('actv_set_staff_access', staffAccess);
  assert.equal(denied.error?.code, '22023', 'Unconfirmed staff must not receive an operational role');
  assert.equal((await context.db.query('select email_confirmed_at from auth.users where id=$1', [staffId])).rows[0].email_confirmed_at, null);
  const staffMessages = new Set((await messagesFor(mailOrigin, staffEmail)).map(row => row.ID));
  assert.equal(staffMessages.size, 0, 'Reserving staff must leave mailbox verification to the holder');
  const staff = visitor();
  const staffLinkRequest = await staff.auth.signInWithOtp({
    email: staffEmail, options: { shouldCreateUser: false, emailRedirectTo: staffCallback },
  });
  assert(!staffLinkRequest.error && !staffLinkRequest.data.session, 'Prepared staff must obtain access through their mailbox');
  const staffLink = await verifyLink({ mailOrigin, apiOrigin, email: staffEmail, previousIds: staffMessages,
    callback: staffCallback, expectedTypes: ['signup','magiclink'] });
  await authenticate(staff, staffLink.credentials, staffId, staffEmail);
  const beforeActivation = await staff.rpc('actv_operations_context');
  assert(!beforeActivation.error && !beforeActivation.data.staff, 'Mailbox confirmation alone must not grant staff privileges');
  const activated = await manager.rpc('actv_set_staff_access', staffAccess);
  assert(!activated.error && activated.data.active === true, 'Confirmed staff identity could not be activated');
  const activeContext = await staff.rpc('actv_operations_context');
  assert(!activeContext.error && activeContext.data.staff && activeContext.data.staff_label === 'Cajero');
  const work = await staff.rpc('actv_can_work_event', { p_event_id: retained.race });
  assert(!work.error && work.data === true, 'Activated staff cannot work at the assigned race');
  const managerPasswordTarget = await manager.rpc('actv_staff_password_target', { p_user: staffId });
  assert.equal(managerPasswordTarget.error?.code, '42501', 'Manager must not replace the holder credentials');
  const deactivated = await manager.rpc('actv_set_staff_access', { ...staffAccess, p_active: false });
  assert(!deactivated.error && deactivated.data.active === false, 'Synthetic staff fixture could not be revoked');
  await context.db.query('delete from actv_payments.staff where user_id=any($1::uuid[])', [[staffId, managerId]]);

  // Verify the same recovery callback that the ACTV form requests.
  // No hosted SMTP is involved.
  const account = await admin.auth.admin.createUser({ email: recoveryEmail, password, email_confirm: true });
  assert(!account.error && account.data.user, 'Recovery fixture creation failed');
  assert.equal(accountReturnPath('//example.invalid/recuperar'), '/mi-actv');
  assert.equal(accountReturnPath('/mi-actv?pedidos=1&redirect=https://example.invalid'), '/mi-actv?pedidos=1');
  const recoveryCallback = appOrigin + passwordRecoveryPath('/organizadores?reanudar=1');
  const reset = await visitor().auth.resetPasswordForEmail(recoveryEmail, { redirectTo: recoveryCallback });
  assert(!reset.error, 'Local Auth did not accept password recovery');
  const recovery = await verifyLink({ mailOrigin, apiOrigin, email: recoveryEmail, previousIds: new Set(),
    callback: recoveryCallback, expectedTypes: ['recovery'] });
  const recovered = visitor();
  await authenticate(recovered, recovery.credentials, account.data.user.id, recoveryEmail);
  const change = await recovered.auth.updateUser({ password: replacement });
  assert(!change.error && change.data.user?.id === account.data.user.id, 'Recovered identity could not change its password');
  const oldPassword = await visitor().auth.signInWithPassword({ email: recoveryEmail, password });
  assert(oldPassword.error && !oldPassword.data.session, 'Recovery did not invalidate the previous password');
  const newPassword = await visitor().auth.signInWithPassword({ email: recoveryEmail, password: replacement });
  assert(!newPassword.error && newPassword.data.user.id === account.data.user.id, 'Updated password did not access the original identity');

  return { localMailSink: true, noAccountFromLogin: true, signupConfirmation: true, singleUseLink: true,
    existingMagicLink: true, exactReturnPaths: true, recipientScoped: true, passwordRecoveryPrimitive: true,
    staffMailboxProofBeforeActivation: true, staffManagerCredentialResetDenied: true,
    hostedMailQualified: false };
}

// Browser contract for the same isolated full-staging server and SMTP sink.
// GoTrue redirects the browser through its real recovery link; no external
// destinations, browser traces, or reusable authentication material are kept.
export async function verifyAuthRecoveryBrowser({ context, browser, appOrigin: browserOrigin }) {
  const apiOrigin = ownedOrigin(context.apiUrl);
  const mailOrigin = ownedOrigin(context.mailUrl);
  const origin = ownedOrigin(browserOrigin);
  const client = createClient(apiOrigin, context.serviceKey, {auth:{persistSession:false, autoRefreshToken:false}});
  const email = 'mail-browser-' + randomUUID() + '@example.invalid';
  const password = 'Synthetic-Before-Aa1!-' + randomUUID();
  const replacement = 'Synthetic-After-Aa1!-' + randomUUID();
  const fixture = await client.auth.admin.createUser({email,password,email_confirm:true});
  assert(!fixture.error && fixture.data.user, 'Synthetic recovery browser identity could not be created');
  const cleanContext = await browser.newContext({viewport:{width:375,height:850},serviceWorkers:'block'});
  try {
    await cleanContext.route('**/*', route => {
      const url = new URL(route.request().url());
      if (['data:','blob:'].includes(url.protocol) || [origin, apiOrigin].includes(url.origin)) return route.continue();
      return route.abort('blockedbyclient');
    });
    const page = await cleanContext.newPage();
    const returnPath = '/mi-actv?pedidos=1';
    const callback = origin + passwordRecoveryPath(returnPath);
    await page.goto(origin + returnPath,{waitUntil:'networkidle',timeout:90000});
    await page.getByRole('button',{name:'Entrar con contraseña',exact:true}).click();
    await page.getByRole('button',{name:'¿Olvidaste tu contraseña?',exact:true}).click();
    await page.getByLabel('Correo electrónico',{exact:true}).fill(email);
    await page.getByRole('button',{name:'Enviar enlace de recuperación',exact:true}).click();
    await page.getByRole('heading',{name:'Revisa tu correo',exact:true}).waitFor({timeout:20000});

    const link = await findVerificationLink({mailOrigin,apiOrigin,email,previousIds:new Set(),callback,expectedTypes:['recovery']});
    await page.goto(link.href,{waitUntil:'networkidle',timeout:90000});
    const newPassword = page.getByLabel('Nueva contraseña',{exact:true});
    const confirm = page.getByLabel('Confirma la contraseña',{exact:true});
    await newPassword.waitFor({timeout:20000});
    assert.equal(new URL(page.url()).hash, '', 'Recovery page must remove the credential fragment');
    await newPassword.fill(replacement);
    await confirm.fill(password);
    await page.getByRole('button',{name:'Guardar contraseña',exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Las contraseñas no coinciden.'}).waitFor();
    await confirm.fill(replacement);
    await page.getByRole('button',{name:'Guardar contraseña',exact:true}).click();
    await page.getByRole('heading',{name:'Contraseña actualizada',exact:true}).waitFor({timeout:20000});
    await page.getByRole('link',{name:'Volver a iniciar sesión',exact:true}).click();
    await page.getByRole('button',{name:'Entrar con contraseña',exact:true}).waitFor({timeout:20000});
    assert.equal(new URL(page.url()).pathname+new URL(page.url()).search,returnPath);
    await page.getByRole('button',{name:'Entrar con contraseña',exact:true}).click();
    await page.getByLabel('Correo electrónico',{exact:true}).fill(email);
    await page.getByLabel('Contraseña',{exact:true}).fill(replacement);
    await page.getByRole('button',{name:'Entrar',exact:true}).click();
    await page.getByRole('button',{name:'Cerrar sesión',exact:true}).waitFor({timeout:20000});
    return { passwordRequestedFromRunner: true, verifiedRecoveryCallback: true, mismatchedPasswordDenied: true,
      privateSessionUpdated: true, originalOrdersPathRestored: true, newPasswordSignedIn: true, hostedMailQualified:false };
  } finally { await cleanContext.close(); }
}
