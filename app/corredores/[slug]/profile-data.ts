import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { cache } from 'react';

export type PublicRunnerProfile = {
  display_name: string;
  bio: string;
  photo_jpeg: string | null;
  club_name?: string;
  next_goal?: string;
  cover_theme?: 'salida' | 'ruta' | 'comunidad';
  network?: { followers: number; following: number };
  achievements: { slug: string; event_name: string; event_date: string; kudos?: number }[];
};

export const getRunnerProfile = cache(async (slug: string): Promise<PublicRunnerProfile | null> => {
  if (!/^[a-f0-9]{32}$/.test(slug)) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw Error('Perfil no disponible');
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc('actv_public_runner_profile', { p_slug: slug }).abortSignal(AbortSignal.timeout(3000));
  if (error) throw Error('Perfil no disponible');
  if (!data || typeof data.display_name !== 'string' || !Array.isArray(data.achievements)) return null;
  return data as PublicRunnerProfile;
});
