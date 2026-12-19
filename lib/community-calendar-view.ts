import type { CommunityEvent } from './community-calendar';

type CalendarOptionRow = {
  event_id: string;
  name: string;
  distance: string | null;
  event_date: string;
  checkout_slug: string | null;
  phase?: string | null;
  public_notice?: string | null;
};

export type CalendarRow = CommunityEvent & {
  checkout_slug: string | null;
  registration_options?: CalendarOptionRow[] | null;
};

export type CommunityRegistrationMetadata = {
  eventId: string;
  name: string;
  distance: string | null;
  eventDate: string;
  checkoutSlug: string | null;
  phase?: string;
  publicNotice?: string;
};

export type CommunityEventMetadata = CommunityEvent & {
  registrationOptions: CommunityRegistrationMetadata[];
};

function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T12:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function optionalText(value: unknown) {
  return value == null || typeof value === 'string';
}

export function communityEventMetadata(row: CalendarRow): CommunityEventMetadata {
  if (!row || typeof row.id !== 'string' || typeof row.name !== 'string' || !calendarDate(row.event_date)
    || !['scheduled','tentative','postponed','cancelled'].includes(row.status)
    || ![row.organizer,row.venue,row.distance,row.flyer_path,row.linked_event_id].every(optionalText)
    || (row.registration_options != null && !Array.isArray(row.registration_options))) {
    throw new Error('Invalid calendar metadata');
  }
  const { registration_options, checkout_slug, ...fields } = row;
  const source = Array.isArray(registration_options) ? registration_options : row.linked_event_id ? [{
    event_id: row.linked_event_id, name: row.name, distance: row.distance, event_date: row.event_date, checkout_slug,
  }] : [];
  if (source.some(option => !option || typeof option.event_id !== 'string' || !option.event_id ||
    typeof option.name !== 'string' || !calendarDate(option.event_date) || !optionalText(option.distance) || !optionalText(option.checkout_slug) || !optionalText(option.phase) || !optionalText(option.public_notice))) {
    throw new Error('Invalid calendar registration metadata');
  }
  const distinct = [...new Map(source.map(option => [option.event_id, option])).values()];
  return {
    ...fields,
    registrationOptions: distinct.map(option => ({
      eventId: option.event_id, name: option.name, distance: option.distance, eventDate: option.event_date,
      checkoutSlug: typeof option.checkout_slug === 'string' && option.checkout_slug ? option.checkout_slug : null,
      ...(option.phase ? { phase:option.phase } : {}),
      ...(option.public_notice ? { publicNotice:option.public_notice } : {}),
    })),
  };
}

// Suppress standalone duplicates across the whole calendar, including rows
// filtered out by the current query. Sale status and date checks are separate.
export function communityRegistrationKeys(entries: CommunityEventMetadata[]) {
  return new Set(entries.flatMap(event => event.registrationOptions.map(option => option.eventId + ':' + event.event_date)));
}

export function visibleCommunityEvents(entries: CommunityEventMetadata[], year: string,
  matches: (...fields: (string | null | undefined)[]) => boolean, dateLabel: (date: string) => string) {
  return entries.filter(event => (!year || event.event_date.startsWith(year)) &&
    matches(event.name, event.organizer, event.distance, event.venue, event.event_date, dateLabel(event.event_date),
      ...event.registrationOptions.filter(option => option.eventDate === event.event_date).flatMap(option => [option.name, option.distance])));
}

export function communityCheckoutExpectation(event: CommunityEventMetadata, option: CommunityRegistrationMetadata) {
  return event.status === 'scheduled' && (!option.phase || option.phase==='scheduled') && option.eventDate === event.event_date && option.checkoutSlug
    ? { eventId: option.eventId, slug: option.checkoutSlug, date: event.event_date }
    : null;
}

export function communityOperationalConflict(calendarDate: string, option: Pick<CommunityRegistrationMetadata,'eventDate'|'phase'>): boolean {
  return option.eventDate !== calendarDate || option.phase === 'cancelled' || option.phase === 'postponed';
}

export function communityOptionNotice(calendarDate: string, option: Pick<CommunityRegistrationMetadata,'name'|'eventDate'|'phase'|'publicNotice'>, formatDate: (date:string)=>string): string | null {
  if (!communityOperationalConflict(calendarDate,option)) return null;
  const status = option.phase==='cancelled' ? 'Cancelada' : option.phase==='postponed' ? 'Aplazada' : 'Fecha actualizada';
  return `${option.name}: ${status}${option.phase==='cancelled' ? '' : ' · '+formatDate(option.eventDate)}${option.publicNotice ? ' · '+option.publicNotice : ''}`;
}
