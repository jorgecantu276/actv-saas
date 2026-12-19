import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { verifyPublicRegistration } from '../_pagos/public-registration';
import { registrationClosed, type RegistrationVerification } from '@/lib/public-registration-policy';
import { calendarFlyerBucket, type CommunityEvent } from '@/lib/community-calendar';
import { communityCheckoutExpectation, communityOperationalConflict, communityEventMetadata, type CalendarRow, type CommunityEventMetadata } from '@/lib/community-calendar-view';

export type PublicRegistrationOption = RegistrationVerification & {
  eventId: string;
  name: string;
  distance: string | null;
  eventDate: string;
  phase?:string;
  publicNotice?:string;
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

function calendarClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(3000) }) } }) : null;
}

export async function loadCommunityCalendarMetadata({ from }: { from?: string } = {}): Promise<CommunityEventMetadata[] | 'legacy' | null> {
  try {
    const db = calendarClient();
    if (!db) return null;
    const { data, error } = await db.rpc('actv_public_community_calendar', {
      p_live_mode: process.env.ACTV_PUBLIC_RACE_MODE === 'live',
    });
    if (error?.code === 'PGRST202') return 'legacy';
    if (error || !Array.isArray(data)) return null;
    return (data as CalendarRow[]).map(communityEventMetadata).filter(row => !from || row.event_date >= from);
  } catch {
    return null;
  }
}

async function loadRegistrationOptions(event: CommunityEventMetadata): Promise<PublicRegistrationOption[]> {
  return Promise.all(event.registrationOptions.map(async option => {
    const expected = communityCheckoutExpectation(event, option);
    return {
      eventId: option.eventId, name: option.name, distance: option.distance, eventDate: option.eventDate,
      phase:option.phase, publicNotice:option.publicNotice,
      ...(expected ? await verifyPublicRegistration(expected) : registrationClosed),
    };
  }));
}

async function loadFlyerUrls(rows: CommunityEventMetadata[]) {
  const paths = [...new Set(rows.flatMap(row => row.flyer_path ? [row.flyer_path] : []))];
  try {
    const db = paths.length ? calendarClient() : null;
    if (!db) return new Map<string, string>();
    const flyers = await db.storage.from(calendarFlyerBucket).createSignedUrls(paths, 900);
    return new Map(flyers.data?.flatMap(item => item.path && item.signedUrl ? [[item.path, item.signedUrl]] : []));
  } catch {
    // Flyer storage failure cannot hide the known calendar dates or affect checkout.
    return new Map<string, string>();
  }
}

export async function hydrateCommunityCalendar(rows: CommunityEventMetadata[], { includeFlyers = true }: { includeFlyers?: boolean } = {}): Promise<PublicCommunityEvent[]> {
  const [flyerUrls, options] = await Promise.all([
    includeFlyers ? loadFlyerUrls(rows) : new Map<string, string>(),
    Promise.all(rows.map(loadRegistrationOptions)),
  ]);
  return rows.map((row, index) => ({
    ...row,
    flyerUrl: row.registrationOptions.some(option=>communityOperationalConflict(row.event_date,option)) ? null : (row.flyer_path && flyerUrls.get(row.flyer_path)) || null,
    registrationOptions: options[index],
  }));
}

export async function loadCommunityCalendar({ from, includeFlyers = true }: { from?: string; includeFlyers?: boolean } = {}): Promise<PublicCommunityEvent[] | 'legacy' | null> {
  const rows = await loadCommunityCalendarMetadata({ from });
  return Array.isArray(rows) ? hydrateCommunityCalendar(rows, { includeFlyers }) : rows;
}
