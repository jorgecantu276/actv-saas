import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { cache } from 'react';

export const getAchievement = cache(async (slug: string) => {
  if (!/^[a-f0-9]{32}$/.test(slug)) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error('No se pudo consultar el logro.');

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc('actv_public_achievement', { p_slug: slug }).abortSignal(AbortSignal.timeout(3000));
  if (error) throw new Error('No se pudo consultar el logro.');
  if (typeof data?.event_name !== 'string' || typeof data?.event_date !== 'string') return null;
  return data as { event_name: string; event_date: string };
});
