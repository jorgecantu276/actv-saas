import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { connection } from 'next/server';

export type PublicRace = {
  event_id: string;
  slug: string;
  name: string;
  date: string;
  distance: string | null;
  price: number;
  available: number;
  venue?: string | null;
  start_time?: string | null;
  image_url?: string | null;
  phase?: 'scheduled' | 'postponed' | 'cancelled';
  sales_paused?: boolean;
  public_message?: string;
};

export async function loadPublicRaces() {
  await connection();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { races: [], unavailable: true };

  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) } });
    const { data, error } = await db.rpc('actv_public_race_schedule', {
      p_live_mode: process.env.ACTV_PUBLIC_RACE_MODE === 'live',
    }).abortSignal(AbortSignal.timeout(3000));

    return error || !Array.isArray(data)
      ? { races: [], unavailable: true }
      : { races: data as PublicRace[], unavailable: false };
  } catch {
    return { races: [], unavailable: true };
  }
}
