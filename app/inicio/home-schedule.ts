import 'server-only';
import { loadCommunityCalendar, openRegistrationOptions, type PublicRegistrationOption } from '../carreras/community-calendar';
import { flyerCalendar2027 } from '../carreras/flyer-calendar';
import { loadPublicRaces } from '../_pagos/public-races';
import { verifyPublicRegistration } from '../_pagos/public-registration';
import { communityOptionNotice } from '@/lib/community-calendar-view';
import { raceDate } from '../_pagos/race-date';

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
  const [{ races, unavailable }, community] = await Promise.all([
    loadPublicRaces(),
    loadCommunityCalendar({ from: today, includeFlyers: false }),
  ]);
  const entries: HomeEvent[] = [];
  let salesUnavailable = unavailable || community === null;
  const linked = new Set<string>();

  if (community === 'legacy' || community === null) {
    for (const [index, month] of flyerCalendar2027.entries()) {
      for (const [day, title] of month.events) {
        const date = '2027-' + String(index + 1).padStart(2, '0') + '-' + day;
        if (date >= today) entries.push({ id: date + title, name: title.replace(/\*$/, ''), date, tentative: title.endsWith('*'), reference: true });
      }
    }
  } else if (community) {
    for (const event of community) {
      for (const option of event.registrationOptions) {
        linked.add(option.eventId + ':' + event.event_date);
        if (option.verificationUnavailable) salesUnavailable = true;
      }
      if (event.status === 'cancelled' || event.status === 'postponed') continue;
      const notices=event.registrationOptions.flatMap(option=>communityOptionNotice(event.event_date,option,raceDate)??[]);
      entries.push({
        id: event.id, name: event.name, date: event.event_date, registrationOptions: event.registrationOptions,
        details: normalizeDetails(event.distance, event.venue, event.organizer,...notices),
        tentative: event.status === 'tentative' || notices.length>0,
      });
    }
  }

  const eligibleRaces = races.filter(race => !linked.has(race.event_id + ':' + race.date) && race.date >= today && race.available > 0 &&
    !race.sales_paused && (!race.phase || race.phase === 'scheduled'));
  const verified = await Promise.all(eligibleRaces.map(async race => ({
    race, verification: await verifyPublicRegistration({ eventId: race.event_id, slug: race.slug, date: race.date }),
  })));
  for (const { race, verification } of verified) {
    if (verification.verificationUnavailable) salesUnavailable = true;
    if (!verification.purchaseUrl) continue;
    const reference = entries.findIndex(entry => entry.reference && entry.date === race.date && entry.name.toLocaleLowerCase('es-MX') === race.name.toLocaleLowerCase('es-MX'));
    if (reference >= 0) entries.splice(reference, 1);
    entries.push({
      id: race.event_id, name: race.name, date: race.date,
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
