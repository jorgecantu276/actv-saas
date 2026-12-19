import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { calendarStatuses } from '@/lib/community-calendar';
import { communityOptionNotice } from '@/lib/community-calendar-view';
import { raceDate } from '../_pagos/race-date';
import styles from './calendar.module.css';
import { openRegistrationOptions, registrationOptionLabel, type PublicCommunityEvent } from './community-calendar';
import { FlyerCalendar } from './flyer-calendar-section';

const monthLabel = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function CommunityCalendar({ entries, terms = [] }: { entries: PublicCommunityEvent[] | 'legacy' | null; terms?: string[] }) {
  if (entries === 'legacy') return <FlyerCalendar terms={terms} />;
  if (entries === null) return <>
    <p className={styles.notice}>El calendario comunitario no está disponible en este momento. Puedes consultar las fechas del cartel de referencia de 2027.</p>
    <FlyerCalendar terms={terms} />
  </>;

  const ordered = [...entries].sort((a,b) => a.event_date.localeCompare(b.event_date));
  const months = Map.groupBy(ordered, entry => entry.event_date.slice(0, 7));
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros' }).format(new Date());
  const firstUpcomingMonth = ordered.find(entry => entry.event_date >= today)?.event_date.slice(0, 7);

  return <>
    <p className={styles.calendarSource}>Matamoros y alrededores · Carreras pedestres, ciclismo y triatlón · {entries.length} {entries.length === 1 ? 'evento' : 'eventos'}</p>
    <div className={styles.publishedMonths}>
      {Array.from(months, ([month, races], index) => (
        <details key={month} open={terms.length > 0 || month === firstUpcomingMonth || (!firstUpcomingMonth && index === 0) || races.some(race => openRegistrationOptions(race.registrationOptions).length > 0)}>
          <summary className={styles.communityMonth}>
            <span>{monthLabel.format(new Date(month + '-01T12:00:00Z'))}</span>
            <span className={styles.monthCount}>{races.length} {races.length === 1 ? 'evento' : 'eventos'}</span>
            <ChevronDown size={18} data-actv-chevron aria-hidden="true" />
          </summary>
          <ul>
            {races.map(race => {
              const logistics = [race.organizer, race.distance, race.venue].filter(Boolean).join(' · ');
              const purchases = openRegistrationOptions(race.registrationOptions);
              const notices = race.registrationOptions.flatMap(option=>communityOptionNotice(race.event_date,option,raceDate)??[]);
              const multiple = race.registrationOptions.length > 1;
              return <li data-multiple-registrations={multiple || undefined} className={styles.publishedRace + ' ' + styles.communityRace} key={race.id} id={'community-race-' + race.id}>
                <time dateTime={race.event_date} aria-label={raceDate(race.event_date)}>{race.event_date.slice(-2)}</time>
                <div className={styles.raceDetails}>
                  <h3>{race.name}</h3>
                  {logistics && <p>{logistics}</p>}
                  {race.status !== 'scheduled' && <p className={styles.communityStatus}>{calendarStatuses[race.status]}</p>}
                  {race.status === 'scheduled' && race.registrationOptions.some(option => option.verificationUnavailable) && <p>No pudimos comprobar todas las inscripciones.</p>}
                  {notices.length > 0 && <div className={styles.communityStatus}><p>Fecha del calendario por verificar. Consulta la información actualizada.</p>{notices.map((notice,index)=><p key={index}>{notice}</p>)}</div>}
                  {race.status === 'scheduled' && notices.length === 0 && purchases.length === 0 && !race.registrationOptions.some(option => option.verificationUnavailable) && <p>Fecha programada · Compra de folio no disponible aquí</p>}
                </div>
                {(race.flyerUrl || purchases.length > 0) && <div className={styles.communityActions}>
                  {race.flyerUrl && <a className={styles.communityFlyer} href={race.flyerUrl} aria-label={'Ver flyer de ' + race.name}>
                    <Image src={race.flyerUrl} alt="" width={56} height={64} unoptimized />
                    <span>Ver flyer</span>
                  </a>}
                  {purchases.length > 0 && <div className={styles.communityOptions}>
                    {purchases.map(option => <Link key={option.eventId} href={option.purchaseUrl} data-actv-command="primary"
                      aria-label={'Comprar folio para ' + (multiple ? registrationOptionLabel(option) + ' · ' + race.name : race.name)}>
                      {multiple ? 'Comprar folio · ' + registrationOptionLabel(option) : 'Comprar folio'} <ArrowUpRight size={16} aria-hidden="true" />
                    </Link>)}
                  </div>}
                </div>}
              </li>;
            })}
          </ul>
        </details>
      ))}
    </div>
    {entries.length === 0 && <p className={styles.notice}>{terms.length ? 'No hay eventos comunitarios que coincidan con la búsqueda.' : 'Aún no hay carreras publicadas en el calendario comunitario.'}</p>}
  </>;
}
