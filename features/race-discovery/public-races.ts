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
  pickup_details?: string | null;
  image_url?: string | null;
  phase?: 'scheduled' | 'postponed' | 'cancelled';
  sales_paused?: boolean;
  public_message?: string;
};

function publicRaceClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }) } });
}

export async function loadPublicRaces() {
  await connection();
  try {
    const db = publicRaceClient();
    if (!db) return { races: [], unavailable: true };
    const args = { p_live_mode: process.env.ACTV_PUBLIC_RACE_MODE === 'live' };
    const { data, error } = await db.rpc('actv_public_race_schedule', args).abortSignal(AbortSignal.timeout(3000));

    return error || !Array.isArray(data)
      ? { races: [], unavailable: true }
      : { races: data as PublicRace[], unavailable: false };
  } catch {
    return { races: [], unavailable: true };
  }
}

export type PublishedEdition = { community_id?: string } & Pick<PublicRace, 'name' | 'date' | 'distance' | 'venue' | 'start_time' | 'pickup_details' | 'phase' | 'public_message'>;

export async function loadPublishedEdition(eventId: string): Promise<PublishedEdition | null | 'unavailable'> {
  await connection();
  try {
    const db = publicRaceClient();
    if (!db) return 'unavailable';
    const { data, error } = await db.rpc('actv_public_event_edition', {
      p_event_id: eventId, p_live_mode: process.env.ACTV_PUBLIC_RACE_MODE === 'live',
    }).abortSignal(AbortSignal.timeout(3000));
    if (error) return 'unavailable';
    return data as PublishedEdition | null;
  } catch {
    return 'unavailable';
  }
}
