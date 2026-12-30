// Disposable, loopback-only public data for production-mode browser timing.
// The private portals use independent browser-intercepted synthetic identities.
import { createServer } from 'node:http';

const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const id = '7870ccd4-f4c0-4719-9cdd-d7b49b85a594';
const slug = 'synthetic-navigation-race';
const name = 'Carrera local de prueba';
const race = { id, slug, name, date, distance: '5K', venue: 'Matamoros', phase: 'scheduled',
  sales_paused: false, available: 50, paymentProviders: ['stripe'], stripeElementsAvailable: true,
  options: [{ id: 1, name: 'General', amountMinor: 35000, currency: 'mxn' }] };
const linkedRace = { ...race, id: '7870ccd4-f4c0-4719-9cdd-d7b49b85a595', slug: 'synthetic-navigation-community', name: 'Carrera comunitaria local' };
const schedule = [race, linkedRace].map(event => ({ event_id: event.id, slug: event.slug, name: event.name, date,
  distance: '5K', price: 35000, venue: 'Matamoros', phase: 'scheduled', sales_paused: false, available: 50 }));
const community = [{ id: '7870ccd4-f4c0-4719-9cdd-d7b49b85a596', name: linkedRace.name, event_date: date,
  organizer: 'ACTV', venue: 'Matamoros', distance: '5K', status: 'scheduled', flyer_path: null,
  linked_event_id: linkedRace.id, checkout_slug: linkedRace.slug, registration_options: [{ event_id: linkedRace.id,
    name: linkedRace.name, distance: '5K', event_date: date, checkout_slug: linkedRace.slug, phase: 'scheduled' }] }];
const delayMs = 350;
const stagger = process.argv.includes('--stagger');
const linkedDelayMs = stagger ? 1800 : delayMs;
if (stagger) community[0].flyer_path = 'synthetic/flyer.png';

const api = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let input = {};
  try { input = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { /* malformed fixture input */ }
  const path = new URL(request.url, 'http://127.0.0.1:18767').pathname;
  response.setHeader('content-type', 'application/json');
  response.setHeader('access-control-allow-origin', 'http://127.0.0.1:18766');
  response.setHeader('access-control-allow-headers', 'authorization,apikey,content-type,x-client-info,x-region');
  response.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  if (request.method === 'OPTIONS') { response.writeHead(204).end(); return; }
  let result;
  let requestDelay = delayMs;
  switch (path) {
    case '/rest/v1/rpc/actv_public_race_schedule': result = schedule; break;
    case '/rest/v1/rpc/actv_public_community_calendar': result = community; break;
    case '/rest/v1/rpc/actv_public_community_edition': result = community.find(row => row.id === input.p_id) ?? null; break;
    case '/rest/v1/rpc/actv_public_race_info': result = [race, linkedRace].find(e => e.slug === input.p_slug) ?? null; break;
    case '/rest/v1/rpc/actv_public_privacy_policy': result = null; break;
    case '/rest/v1/rpc/actv_public_capture_status': result = { allowed: false, sandbox_enabled: true }; break;
    case '/rest/v1/rpc/actv_public_achievement': result = { event_name: name, event_date: date }; break;
    case '/storage/v1/object/sign/calendar-flyers':
      requestDelay = stagger ? 2450 : delayMs;
      result = input.paths.map(path => ({ path, signedURL: '/object/sign/calendar-flyers/' + path + '?token=local-test' }));
      break;
    case '/storage/v1/object/sign/calendar-flyers/synthetic/flyer.png':
      response.setHeader('content-type', 'image/png');
      response.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF4sAAAAASUVORK5CYII=', 'base64'));
      return;
    case '/functions/v1/actv-checkout':
      if (input.action === 'event' && input.slug === linkedRace.slug) requestDelay = linkedDelayMs;
      if (input.action === 'event' && [race, linkedRace].some(e => e.slug === input.slug)) result = { event: [race, linkedRace].find(e => e.slug === input.slug) };
      else if (input.action === 'status') result = { status: 'issued', folios: ['LOCAL-001'], amount: 35000, currency: 'mxn', provider: 'stripe', race };
      else { response.statusCode = 404; result = { error: 'event_not_found' }; }
      break;
    default: response.statusCode = 404; result = { error: 'unexpected_local_fixture_request' };
  }
  await new Promise(resolve => setTimeout(resolve, requestDelay));
  response.end(JSON.stringify(result));
});

api.listen(18767, '127.0.0.1', () => console.log(JSON.stringify({ api: 'http://127.0.0.1:18767', delayMs, linkedDelayMs, slug, name, date })));
