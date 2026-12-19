import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { verifyPublicRegistration } from '../_pagos/public-registration';
import { registrationClosed, type RegistrationVerification } from '@/lib/public-registration-policy';
import { calendarFlyerBucket, type CommunityEvent } from '@/lib/community-calendar';

type CalendarOptionRow = {
  event_id: string;
  name: string;
  distance: string | null;
  event_date: string;
  checkout_slug: string | null;
};

type CalendarRow = CommunityEvent & { checkout_slug: string | null; registration_options?: CalendarOptionRow[] | null };
export type PublicRegistrationOption = RegistrationVerification & {
  eventId: string;
  name: string;
  distance: string | null;
  eventDate: string;
};
type OpenRegistrationOption = PublicRegistrationOption & { purchaseUrl: string };
export type PublicCommunityEvent = CommunityEvent & { flyerUrl: string | null; registrationOptions: PublicRegistrationOption[] };

export function openRegistrationOptions(options: PublicRegistrationOption[] = []) {
  return options.filter((option): option is OpenRegistrationOption => typeof option.purchaseUrl === 'string');
}

export function registrationOptionLabel(option: PublicRegistrationOption) {
  const distance = option.distance?.trim();
  return distance && distance !== 'Por confirmar' && !option.name.toLocaleLowerCase('es-MX').includes(distance.toLocaleLowerCase('es-MX'))
    ? `${option.name} · ${distance}` : option.name;
}

async function loadRegistrationOptions(row: CalendarRow): Promise<PublicRegistrationOption[]> {
  const source = Array.isArray(row.registration_options) ? row.registration_options : row.linked_event_id ? [{
    event_id: row.linked_event_id, name: row.name, distance: row.distance, event_date: row.event_date, checkout_slug: row.checkout_slug,
  }] : [];
  const distinct = [...new Map(source.filter(option => option.event_id).map(option => [option.event_id, option])).values()];
  return Promise.all(distinct.map(async option => ({
    eventId: option.event_id, name: option.name, distance: option.distance, eventDate: option.event_date,
    ...(row.status === 'scheduled' && option.event_date === row.event_date && option.checkout_slug
      ? await verifyPublicRegistration({ eventId: option.event_id, slug: option.checkout_slug, date: row.event_date }) : registrationClosed),
  })));
}

export async function loadCommunityCalendar({ from, includeFlyers = true }: { from?: string; includeFlyers?: boolean } = {}): Promise<PublicCommunityEvent[] | 'legacy' | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  try {
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(3000) }) } });
    const { data, error } = await db.rpc('actv_public_community_calendar', {
      p_live_mode: process.env.ACTV_PUBLIC_RACE_MODE === 'live',
    });
    if (error?.code === 'PGRST202') return 'legacy';
    if (error || !Array.isArray(data)) return null;
    const rows = (data as CalendarRow[]).filter(row => !from || row.event_date >= from);
    const paths = includeFlyers ? rows.flatMap(row => row.flyer_path ? [row.flyer_path] : []) : [];
    const [flyers, options] = await Promise.all([
      paths.length ? db.storage.from(calendarFlyerBucket).createSignedUrls(paths, 900) : null,
      Promise.all(rows.map(loadRegistrationOptions)),
    ]);
    const flyerUrls = new Map(flyers?.data?.map(item => [item.path, item.signedUrl]));
    return rows.map((row, index) => ({
      ...row,
      flyerUrl: (row.flyer_path && flyerUrls.get(row.flyer_path)) || null,
      registrationOptions: options[index],
    }));
  } catch {
    return null;
  }
}
