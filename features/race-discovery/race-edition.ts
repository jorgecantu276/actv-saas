import 'server-only';
import { cache } from 'react';
import { raceDate } from '@/shared/ui/race-date';
import { verifyPublicRegistration } from '@/features/registration/public-registration';
import { registrationClosed } from '@/features/registration/public-registration-policy';
import { archivedEditions, communityEditionId, flyerEditions } from './edition-paths';
import { calendarStatuses } from './community-calendar';
import { communityOperationalConflict, communityOptionNotice, type CommunityEventMetadata } from './community-calendar-view';
import { hydrateCommunityCalendar, loadCommunityCalendarMetadata, type PublicRegistrationOption } from './public-community-calendar';
import { loadPublishedEdition, loadPublicRaces, type PublishedEdition, type PublicRace } from './public-races';

type EditionData = {
  name: string;
  year: string;
  date?: string;
  status: string;
  facts: string[];
  notices?: string[];
  poster?: string | null;
  story?: string;
  registrations?: PublicRegistrationOption[];
  emptyRegistration?: string;
};
type Lookup = { kind: 'found'; edition: EditionData } | { kind: 'redirect'; id: string } | { kind: 'unavailable' | 'missing' };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const present = (text: string | null | undefined): text is string => Boolean(text && text !== 'Por confirmar');
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros' }).format(new Date());

async function communityData(row: CommunityEventMetadata): Promise<EditionData> {
  const [[race], logistics] = await Promise.all([
    hydrateCommunityCalendar([row]),
    Promise.all(row.registrationOptions.filter(option => !communityOperationalConflict(row.event_date, option)).map(async option => {
      const detail = await loadPublishedEdition(option.eventId);
      if (!detail || detail === 'unavailable' || detail.date !== row.event_date) return [];
      const label = row.registrationOptions.length > 1 ? option.name + ' · ' : '';
      return [detail.venue !== row.venue ? detail.venue : null, detail.start_time && 'Hora de salida · ' + detail.start_time,
        detail.pickup_details && 'Entrega de kits · ' + detail.pickup_details].filter(present).map(fact => label + fact);
    })),
  ]);
  const past = race.event_date < today();
  const notices = race.registrationOptions.flatMap(option => communityOptionNotice(race.event_date, option, raceDate) ?? []);
  return {
    name: race.name, year: race.event_date.slice(0,4), date: race.event_date,
    status: notices.length ? 'Fecha del calendario por verificar' : past && race.status === 'scheduled' ? 'Fecha pasada' : calendarStatuses[race.status],
    facts: [race.distance, race.venue, race.organizer && 'Organiza ' + race.organizer, ...logistics.flat()].filter(present),
    poster: race.flyerUrl, notices, registrations: past ? [] : race.registrationOptions,
    emptyRegistration: past ? 'Inscripción cerrada' : undefined,
  };
}

async function operationalData(race: PublicRace | PublishedEdition): Promise<EditionData> {
  const current = 'slug' in race;
  const eligible = current && race.date >= today() && !race.sales_paused && race.available > 0 && (!race.phase || race.phase === 'scheduled');
  const verification = eligible ? await verifyPublicRegistration({ eventId: race.event_id, slug: race.slug, date: race.date }) : registrationClosed;
  return {
    name: race.name, year: race.date.slice(0,4), date: race.date,
    status: race.phase && race.phase !== 'scheduled' ? calendarStatuses[race.phase] : race.date >= today() ? 'Programada' : 'Fecha pasada',
    facts: [race.distance, race.venue, race.start_time && 'Hora de salida · ' + race.start_time.slice(0,5),
      race.pickup_details && 'Entrega de kits · ' + race.pickup_details].filter(present),
    registrations: current ? [{eventId: race.event_id, eventDate: race.date, name: race.name, distance: race.distance, ...verification}] : [],
    notices: race.public_message ? [race.public_message] : [],
    emptyRegistration: !current ? (race.date < today() ? 'Inscripción cerrada' : undefined) : race.sales_paused ? 'Inscripciones pausadas' : race.available <= 0 ? 'Sin lugares disponibles' : undefined,
  };
}

export const lookupEdition = cache(async (id: string): Promise<Lookup> => {
  const archive = archivedEditions.find(entry => entry.id === id);
  if (archive) return { kind: 'found', edition: {
    name: archive.name, year: '2026', status: 'Archivo ACTV', facts: archive.lines,
    poster: archive.poster, story: archive.story, emptyRegistration: 'Inscripción cerrada',
  } };
  const flyer = flyerEditions.find(entry => entry.id === id);
  if (flyer) return { kind: 'found', edition: {
    name: flyer.name, year: '2027', date: flyer.date, status: 'Cartel de referencia',
    facts: [], notices: [flyer.tentative ? 'Fecha por confirmar según el cartel de 2027.' : 'Fecha publicada en el cartel de 2027, sujeta a cambios.'],
    poster: '/historico/calendario-deportivo-matamoros-2027.png',
  } };

  const eventId = id.slice(id.indexOf('-') + 1);
  if (!uuid.test(eventId)) return { kind: 'missing' };
  if (id.startsWith('comunidad-')) {
    const metadata = await loadCommunityCalendarMetadata();
    if (metadata === null) return { kind: 'unavailable' };
    const entry = Array.isArray(metadata) && metadata.find(row => row.id === eventId);
    return entry ? { kind: 'found', edition: await communityData(entry) } : { kind: 'missing' };
  }
  if (!id.startsWith('evento-')) return { kind: 'missing' };
  const [record, schedule] = await Promise.all([loadPublishedEdition(eventId), loadPublicRaces()]);
  if (record && record !== 'unavailable' && record.community_id) return { kind: 'redirect', id: communityEditionId(record.community_id) };
  const race = schedule.races.find(entry => entry.event_id === eventId);
  if (race) return { kind: 'found', edition: await operationalData({ ...race, pickup_details: record && record !== 'unavailable' ? record.pickup_details : undefined }) };
  if (record && record !== 'unavailable') {
    const edition = await operationalData(record);
    if (schedule.unavailable && record.date >= today()) edition.emptyRegistration = 'No pudimos comprobar la inscripción en línea';
    return { kind: 'found', edition };
  }
  return { kind: schedule.unavailable || record === 'unavailable' ? 'unavailable' : 'missing' };
});
