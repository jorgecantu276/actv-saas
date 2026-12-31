import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { connection } from 'next/server';
import { calendarVerifier, type verifyPublicRegistration } from '../registration/public-registration';
import { registrationClosed, type RegistrationVerification } from '@/features/registration/public-registration-policy';
import { calendarFlyerBucket, type CommunityEvent } from '@/features/race-discovery/community-calendar';
import { communityCheckoutExpectation, communityOperationalConflict, communityEventMetadata, type CalendarRow, type CommunityEventMetadata } from '@/features/race-discovery/community-calendar-view';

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
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', signal: init?.signal ?? AbortSignal.timeout(3000) }) } }) : null;
}

export async function loadCommunityCalendarMetadata({ from }: { from?: string } = {}): Promise<CommunityEventMetadata[] | 'legacy' | null> {
  await connection();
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

export async function loadCommunityEdition(id: string): Promise<CommunityEventMetadata | null | 'unavailable'> {
  await connection();
  try {
    const db = calendarClient();
    if (!db) return 'unavailable';
    const { data, error } = await db.rpc('actv_public_community_edition', {
      p_id: id, p_live_mode: process.env.ACTV_PUBLIC_RACE_MODE === 'live',
    });
    if (error) return 'unavailable';
    return data ? communityEventMetadata(data as CalendarRow) : null;
  } catch { return 'unavailable'; }
}

export async function loadRegistrationOptions(event: CommunityEventMetadata, verify: typeof verifyPublicRegistration): Promise<PublicRegistrationOption[]> {
  return Promise.all(event.registrationOptions.map(async option => {
    const expected = communityCheckoutExpectation(event, option);
    return {
      eventId: option.eventId, name: option.name, distance: option.distance, eventDate: option.eventDate,
      phase:option.phase, publicNotice:option.publicNotice,
      ...(expected ? await verify(expected) : registrationClosed),
    };
  }));
}

export async function loadFlyerUrls(rows: CommunityEventMetadata[]) {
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

export async function hydrateCommunityCalendar(rows: CommunityEventMetadata[], {
  includeFlyers = true, verify = calendarVerifier(),
}: { includeFlyers?: boolean; verify?: typeof verifyPublicRegistration } = {}): Promise<PublicCommunityEvent[]> {
  const [flyerUrls, options] = await Promise.all([
    includeFlyers ? loadFlyerUrls(rows) : new Map<string, string>(),
    Promise.all(rows.map(row => loadRegistrationOptions(row, verify))),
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
