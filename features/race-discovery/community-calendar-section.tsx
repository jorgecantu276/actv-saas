import Image from 'next/image';
import { Suspense, type ReactNode } from 'react';
import { communityEditionId, editionHref } from './edition-paths';
import Link from '@/shared/ui/RouteLink';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { calendarStatuses } from '@/features/race-discovery/community-calendar';
import { communityCheckoutExpectation, communityOperationalConflict, communityOptionNotice, type CommunityEventMetadata } from '@/features/race-discovery/community-calendar-view';
import { raceDate } from '../../shared/ui/race-date';
import styles from './calendar.module.css';
import { openRegistrationOptions, registrationOptionLabel, type PublicRegistrationOption } from './public-community-calendar';

const weekday = new Intl.DateTimeFormat('es-MX', { weekday: 'short', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });

type RegistrationChecks = Map<string, Promise<PublicRegistrationOption[]>>;

async function CommunityRegistrationStatus({ options, scheduled, hasNotices }: {
  options: Promise<PublicRegistrationOption[]>; scheduled: boolean; hasNotices: boolean;
}) {
  if (!scheduled) return null;
  const verified = await options;
  const available = openRegistrationOptions(verified).length > 0;
  if (verified.some(option => option.verificationUnavailable)) return <>
    {available && <p className={styles.online}>Inscripción abierta</p>}
    <p>No pudimos comprobar todas las inscripciones.</p>
  </>;
  if (available) return <p className={styles.online}>Inscripción abierta</p>;
  if (!hasNotices) return <p>Sin venta en ACTV</p>;
  return null;
}

async function CommunityPurchaseLinks({ race, options }: { race: CommunityEventMetadata; options: Promise<PublicRegistrationOption[]> }) {
  const purchases = openRegistrationOptions(await options);
  const multiple = race.registrationOptions.length > 1;
  if (!purchases.length) return null;
  return <div className={styles.communityOptions}>
    {purchases.map(option => <Link key={option.eventId} href={option.purchaseUrl} data-actv-command="primary"
      aria-label={'Comprar folio para ' + (multiple ? registrationOptionLabel(option) + ' · ' + race.name : race.name)}>
      {multiple ? 'Comprar folio · ' + registrationOptionLabel(option) : <>Comprar<span className={styles.folioSuffix}> folio</span></>} <ArrowUpRight size={16} aria-hidden="true" />
    </Link>)}
  </div>;
}

async function CommunityFlyer({ race, flyers }: { race: CommunityEventMetadata; flyers: Promise<Map<string, string>> }) {
  const url = race.flyer_path && (await flyers).get(race.flyer_path);
  if (!url || race.registrationOptions.some(option => communityOperationalConflict(race.event_date, option))) return null;
  return <a className={styles.communityFlyer} href={url} aria-label={'Ver flyer de ' + race.name}>
    <Image src={url} alt="" width={56} height={64} unoptimized />
    <span>Ver flyer</span>
  </a>;
}

export type CalendarEntry = { date: string; row: ReactNode; hasRegistration: boolean };

export function communityRows(entries: CommunityEventMetadata[], checks: RegistrationChecks, flyers: Promise<Map<string, string>>): CalendarEntry[] {
  return entries.map(race => {
    const logistics = [race.distance, race.venue || race.organizer].filter(Boolean).join(' · ');
    const options = checks.get(race.id)!;
    const hasCandidate = race.registrationOptions.some(option => communityCheckoutExpectation(race, option));
    const notices = race.registrationOptions.flatMap(option=>communityOptionNotice(race.event_date,option,raceDate)??[]);
    const multiple = race.registrationOptions.length > 1;
    return { date: race.event_date, hasRegistration: hasCandidate, row: <li data-multiple-registrations={multiple || undefined} className={styles.publishedRace + ' ' + styles.communityRace} key={race.id} id={'community-race-' + race.id}>
      <time dateTime={race.event_date} aria-label={raceDate(race.event_date)}>{race.event_date.slice(-2)}<small>{weekday.format(new Date(race.event_date))}</small></time>
      <div className={styles.raceDetails}>
        <h3><Link href={editionHref(communityEditionId(race.id))} className={styles.editionLink}>{race.name}</Link></h3>
        {logistics && <p>{logistics}</p>}
        {race.status !== 'scheduled' && <p className={styles.communityStatus}>{calendarStatuses[race.status]}</p>}
        {notices.length > 0 && <div className={styles.communityStatus}><p>Fecha del calendario por verificar. Consulta la información actualizada.</p>{notices.map((notice,index)=><p key={index}>{notice}</p>)}</div>}
        <Suspense fallback={hasCandidate && <p role="status">Comprobando inscripción en línea…</p>}>
          <CommunityRegistrationStatus options={options} scheduled={race.status === 'scheduled'} hasNotices={notices.length > 0} />
        </Suspense>
      </div>
      {(race.flyer_path || hasCandidate) && <div className={styles.communityActions}>
        {race.flyer_path && <Suspense fallback={null}><CommunityFlyer race={race} flyers={flyers} /></Suspense>}
        {hasCandidate && <Suspense fallback={null}><CommunityPurchaseLinks race={race} options={options} /></Suspense>}
      </div>}
    </li> };
  });
}

export function CalendarMonths({ entries, expanded }: { entries: CalendarEntry[]; expanded: boolean }) {
  const ordered = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const months = Map.groupBy(ordered, entry => entry.date.slice(0, 7));
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros' }).format(new Date());
  const firstUpcomingMonth = ordered.find(entry => entry.date >= today)?.date.slice(0, 7);

  return <div className={styles.publishedMonths}>
    {Array.from(months, ([month, races], index) => (
      <details key={month} open={expanded || month === firstUpcomingMonth || (!firstUpcomingMonth && index === 0) || races.some(race => race.hasRegistration)}>
        <summary className={styles.communityMonth}>
          <span>{monthLabel.format(new Date(month + '-01T12:00:00Z'))}</span>
          <span className={styles.monthCount}>{races.length} {races.length === 1 ? 'evento' : 'eventos'}</span>
          <ChevronDown size={18} data-actv-chevron aria-hidden="true" />
        </summary>
        <ul>{races.map(race => race.row)}</ul>
      </details>
    ))}
  </div>;
}
