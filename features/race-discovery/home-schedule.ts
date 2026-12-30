import 'server-only';
import { communityEditionId, eventEditionId, flyerEditionId } from './edition-paths';
import { hydrateCommunityCalendar, loadCommunityCalendarMetadata, openRegistrationOptions, type PublicRegistrationOption } from './public-community-calendar';
import { flyerCalendar2027 } from './flyer-calendar';
import { loadPublicRaces } from './public-races';
import { verifyPublicRegistration } from '../registration/public-registration';
import { communityOptionNotice, communityRegistrationKeys } from '@/features/race-discovery/community-calendar-view';
import { registrationVerifierForRender } from '@/features/registration/public-registration-policy';
import { raceDate } from '../../shared/ui/race-date';

type HomeEvent = {
  id: string;
  name: string;
  date: string;
  details?: string;
  registrationOptions?: PublicRegistrationOption[];
  tentative?: boolean;
  reference?: boolean;
};

const normalizeDetails = (...values: (string | null | undefined)[]) =>
  values.filter(value => value && value !== 'Por confirmar').join(' · ');

export async function loadHomeSchedule() {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros' }).format(new Date());
  const [{ races, unavailable }, communityMetadata] = await Promise.all([
    loadPublicRaces(),
    loadCommunityCalendarMetadata({ from: today }),
  ]);
  const linked = communityRegistrationKeys(Array.isArray(communityMetadata) ? communityMetadata : []);
  const eligibleRaces = races.filter(race => !linked.has(race.event_id + ':' + race.date) && race.date >= today && race.available > 0 &&
    !race.sales_paused && (!race.phase || race.phase === 'scheduled'));
  const verify = registrationVerifierForRender(verifyPublicRegistration);
  const [community, verified] = await Promise.all([
    Array.isArray(communityMetadata) ? hydrateCommunityCalendar(communityMetadata, { includeFlyers: false, verify }) : communityMetadata,
    Promise.all(eligibleRaces.map(async race => ({
      race, verification: await verify({ eventId: race.event_id, slug: race.slug, date: race.date }),
    }))),
  ]);
  const entries: HomeEvent[] = [];
  let salesUnavailable = unavailable || community === null;

  if (community === 'legacy' || community === null) {
    for (const [index, month] of flyerCalendar2027.entries()) {
      for (const [day, title] of month.events) {
        const date = '2027-' + String(index + 1).padStart(2, '0') + '-' + day;
        if (date >= today) entries.push({ id: flyerEditionId(date, title), name: title.replace(/\*$/, ''), date, tentative: title.endsWith('*'), reference: true });
      }
    }
  } else if (community) {
    for (const event of community) {
      for (const option of event.registrationOptions) {
        if (option.verificationUnavailable) salesUnavailable = true;
      }
      if (event.status === 'cancelled' || event.status === 'postponed') continue;
      const notices=event.registrationOptions.flatMap(option=>communityOptionNotice(event.event_date,option,raceDate)??[]);
      entries.push({
        id: communityEditionId(event.id), name: event.name, date: event.event_date, registrationOptions: event.registrationOptions,
        details: normalizeDetails(event.distance, event.venue || event.organizer, ...notices),
        tentative: event.status === 'tentative' || notices.length>0,
      });
    }
  }

  for (const { race, verification } of verified) {
    if (verification.verificationUnavailable) salesUnavailable = true;
    if (!verification.purchaseUrl) continue;
    const reference = entries.findIndex(entry => entry.reference && entry.date === race.date && entry.name.toLocaleLowerCase('es-MX') === race.name.toLocaleLowerCase('es-MX'));
    if (reference >= 0) entries.splice(reference, 1);
    entries.push({
      id: eventEditionId(race.event_id), name: race.name, date: race.date,
      details: normalizeDetails(race.distance, race.venue),
      registrationOptions: [{ eventId: race.event_id, name: race.name, distance: race.distance, eventDate: race.date, ...verification }],
    });
  }

  entries.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'es-MX'));
  const next = entries.slice(0, 3);
  const firstSale = entries.find(entry => openRegistrationOptions(entry.registrationOptions).length > 0);
  if (firstSale && !next.some(entry => openRegistrationOptions(entry.registrationOptions).length > 0)) next.splice(2, 1, firstSale);
  return { next, hasOpenRegistration: Boolean(firstSale), salesUnavailable, calendarUnavailable: community === null };
}
