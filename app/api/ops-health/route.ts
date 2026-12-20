import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/shared/supabase/database.types';
import identity from '../../../lib/release-identity.generated.json';
import { operationalHealthResponse } from '@/lib/operational-health';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export function GET(request: Request) {
  return operationalHealthResponse(request, {
    env: process.env,
    identity,
    async loadSummary(liveMode) {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) throw new Error('Database not configured');
      const db = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await db.rpc('actv_operational_health', { p_live_mode: liveMode }).abortSignal(AbortSignal.timeout(5000));
      if (error) throw new Error('Aggregate unavailable');
      return data;
    },
  });
}
