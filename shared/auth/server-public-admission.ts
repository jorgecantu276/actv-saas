import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { syntheticAdmission, verifyPublicAdmission } from '../../supabase/functions/_shared/public-admission';

export function publicIntakeClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}

export async function publicAdmission(request: Request, token: unknown, action: 'quote' | 'whatsapp') {
  if (syntheticAdmission(process.env.ACTV_PUBLIC_RACE_MODE, request.url, process.env.NEXT_PUBLIC_SUPABASE_URL)) return null;
  const client = publicIntakeClient();
  const result = await verifyPublicAdmission({ token, action, secret: process.env.ACTV_TURNSTILE_SECRET_KEY,
    origin: process.env.ACTV_STAFF_ORIGIN, mode: process.env.ACTV_PUBLIC_RACE_MODE, backend: process.env.NEXT_PUBLIC_SUPABASE_URL, consume: async digest => {
      if (!client) throw Error('Admission database unavailable');
      const { data, error } = await client.rpc('actv_consume_public_admission', { p_digest: digest });
      if (error) throw Error('Admission database unavailable');
      return data === true;
    } });
  return result === 'verified' ? null : Response.json({ success: false, code: result },
    { status: result === 'challenge_required' ? 403 : 503 });
}
