import identity from '@/lib/release-identity.generated.json';
import { readHealthBacklog } from '@/lib/operational-health';
import { currentMaintenanceMonitor } from '@/features/event-operations/maintenance-monitor';

export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) => Response.json(body, { status,
  headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Authorization' } });

export async function GET(request: Request) {
  const authorization = request.headers.get('authorization');
  if (!authorization || !/^Bearer [^\s,]+$/.test(authorization)) return reply({ error: 'session_required' }, 401);
  const mode = process.env.ACTV_PUBLIC_RACE_MODE === 'test' ? 'sandbox' : process.env.ACTV_PUBLIC_RACE_MODE;
  const database = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const apiKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!database || !apiKey || (mode !== 'live' && mode !== 'sandbox')) return reply({ error: 'unavailable' }, 503);
  try {
    const response = await fetch(new URL('/rest/v1/rpc/actv_maintenance_overview', database), {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { apikey: apiKey, Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_live_mode: mode === 'live' }),
    });
    if (response.status === 401 || response.status === 403) return reply({ error: 'restricted' }, response.status);
    if (!response.ok) throw new Error('Aggregate unavailable');
    const data = await response.json();
    if (data?.health?.mode !== mode || !Array.isArray(data.health.signals) || !readHealthBacklog(data.health.backlog) ||
      !Array.isArray(data.workers) || !data.sample || !Number.isFinite(Date.parse(data.health.observed_at))) {
      throw new Error('Invalid maintenance aggregate');
    }
    const monitor = await currentMaintenanceMonitor(identity.environment, identity.sourceSha, mode);
    return reply({ ...data, identity, monitor });
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
}
