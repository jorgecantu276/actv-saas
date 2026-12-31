// Run this one-time sandbox helper from a private local directory.
// start prints a browser URL. exchange reads the full callback URL from stdin.
const stateFile = '.env.mercadopago-oauth-state';
const tokenFile = '.env.mercadopago-sandbox-token';
const authorizeEndpoint = 'https://auth.mercadopago.com.mx/authorization';
const tokenEndpoint = 'https://api.mercadopago.com/oauth/token';

class PilotError extends Error {}

function required(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new PilotError(`Set ${name} before running this command.`);
  return value;
}

function config() {
  const clientId = required('ACTV_MP_TEST_APP_ID');
  const collectorId = required('ACTV_MP_TEST_COLLECTOR_ID');
  const redirectUri = required('ACTV_MP_TEST_OAUTH_REDIRECT_URI');
  if (![clientId, collectorId].every((value) => /^[1-9]\d{0,18}$/.test(value))) {
    throw new PilotError(
      'Use the ACTV application ID and the separate test seller user ID from Mercado Pago.',
    );
  }
  const redirect = URL.parse(redirectUri);
  if (redirect?.protocol !== 'https:' || redirect.username || redirect.password || /[?#]/.test(redirectUri)) {
    throw new PilotError(
      'Use the exact registered HTTPS OAuth Redirect URL, without credentials, query or fragment.',
    );
  }
  return { clientId, collectorId, redirectUri };
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function start(settings: ReturnType<typeof config>) {
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const url = new URL(authorizeEndpoint);
  url.search = new URLSearchParams({
    client_id: settings.clientId,
    response_type: 'code',
    platform_id: 'mp',
    redirect_uri: settings.redirectUri,
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
  }).toString();
  await Deno.writeTextFile(stateFile, JSON.stringify({ ...settings, state, verifier }), {
    createNew: true,
    mode: 0o600,
  });
  console.log(url.href);
}

function callbackCode(callback: string, registeredUri: string, state: string): string {
  const address = URL.parse(callback);
  const query = callback.indexOf('?');
  if (query === -1 || callback.slice(0, query) !== registeredUri || !address || callback.includes('#')) {
    throw new PilotError('The pasted callback URL does not match the registered redirect.');
  }
  const receivedStates = address.searchParams.getAll('state');
  if (receivedStates.length !== 1 || receivedStates[0] !== state) {
    throw new PilotError('OAuth state mismatch. Use the callback from the current authorization attempt.');
  }
  if (address.searchParams.has('error')) {
    throw new PilotError('Mercado Pago did not authorize this test seller.');
  }
  const codes = address.searchParams.getAll('code');
  if (codes.length !== 1 || !/^[A-Za-z0-9._~-]{1,512}$/.test(codes[0])) {
    throw new PilotError('The callback does not contain a single valid authorization code.');
  }
  return codes[0];
}

async function exchange(settings: ReturnType<typeof config>) {
  const clientSecret = required('ACTV_MP_TEST_OAUTH_CLIENT_SECRET');
  const pending = JSON.parse(await Deno.readTextFile(stateFile));
  const challengePart = /^[A-Za-z0-9_-]{43}$/;
  if (
    pending.clientId !== settings.clientId || pending.collectorId !== settings.collectorId ||
    pending.redirectUri !== settings.redirectUri || !challengePart.test(pending.verifier) ||
    !challengePart.test(pending.state)
  ) throw new PilotError('OAuth settings changed since start or the local attempt file is invalid.');

  try {
    await Deno.lstat(tokenFile);
    throw new PilotError(
      'The local sandbox token file already exists. Use a fresh private working directory.',
    );
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }

  const callback = (await new Response(Deno.stdin.readable).text()).trim();
  const code = callbackCode(callback, settings.redirectUri, pending.state);
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      client_id: settings.clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      redirect_uri: settings.redirectUri,
      code,
      code_verifier: pending.verifier,
      test_token: 'true',
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const errors = [
      'invalid_client',
      'invalid_grant',
      'invalid_scope',
      'invalid_request',
      'unauthorized_client',
    ];
    const detail = errors.includes(data?.error) ? ` (${data.error})` : '';
    throw new PilotError(`Mercado Pago rejected the sandbox exchange with HTTP ${response.status}${detail}.`);
  }

  const userId = data?.user_id;
  const validId = typeof userId === 'string' || Number.isSafeInteger(userId);
  if (data?.live_mode !== false || !validId || String(userId) !== settings.collectorId) {
    throw new PilotError('OAuth did not return the expected sandbox seller. No credentials were saved.');
  }
  const token = data.access_token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(token) || data.token_type !== 'bearer') {
    throw new PilotError('Mercado Pago did not return a valid bearer token. No credentials were saved.');
  }

  const dotenv = [
    `ACTV_MP_TEST_APP_ID=${settings.clientId}`,
    `ACTV_MP_TEST_COLLECTOR_ID=${settings.collectorId}`,
    `ACTV_MP_TEST_SELLER_TOKEN=${token}`,
    '',
  ].join('\n');
  await Deno.writeTextFile(tokenFile, dotenv, { createNew: true, mode: 0o600 });
  console.log(`Verified sandbox seller ${settings.collectorId}. Saved credentials in ${tokenFile}.`);
  try {
    await Deno.remove(stateFile);
  } catch {
    console.error(`Remove the consumed attempt file ${stateFile} from the local working directory.`);
  }
}

try {
  const [command] = Deno.args;
  if (Deno.args.length !== 1 || (command !== 'start' && command !== 'exchange')) {
    throw new PilotError('Usage: mercadopago-sandbox-oauth.ts start | exchange');
  }
  const settings = config();
  if (command === 'start') await start(settings);
  else await exchange(settings);
} catch (error) {
  console.error(
    error instanceof PilotError
      ? error.message
      : error instanceof Deno.errors.AlreadyExists
      ? 'An OAuth state or token file already exists here.'
      : error instanceof Deno.errors.NotFound
      ? 'Run start in this directory before exchanging the callback.'
      : 'The local sandbox OAuth attempt failed. Check permissions and Mercado Pago connectivity.',
  );
  Deno.exitCode = 1;
}
