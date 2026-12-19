import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../_pagos/public-site';
import { loadPublicRaces, type PublicRace } from '../_pagos/public-races';
import { verifyPublicRegistration } from '../_pagos/public-registration';
import { registrationClosed, type RegistrationVerification } from '@/lib/public-registration-policy';
import { EditorialCover } from '../_pagos/editorial-cover';
import { EditorialClose, PassageHeading, PassagePhoto } from '../_pagos/editorial-passage';
import { calendarPhotos, clubPhotos } from '../_pagos/race-photography';
import layout from '../_pagos/public-site.module.css';
import styles from './calendar.module.css';
import { PublishedCalendar } from './published-calendar-section';
import { CommunityCalendar } from './community-calendar-section';
import { loadCommunityCalendar, openRegistrationOptions } from './community-calendar';
import { calendarMatches, calendarSearchTerms } from './calendar-search';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calendario de carreras | ACTV' };

const price = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const monthLabel = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonth = new Intl.DateTimeFormat('es-MX', { month: 'short', timeZone: 'UTC' });

type Registration = PublicRace & RegistrationVerification;

function raceAvailability(race: Registration) {
  if (race.phase === 'cancelled') return 'Cancelada';
  if (race.phase === 'postponed') return 'Aplazada';
  if (race.sales_paused) return 'Inscripciones pausadas';
  if (race.available <= 0) return 'Sin lugares disponibles';
  if (race.verificationUnavailable) return 'No pudimos comprobar la inscripción en línea';
  if (!race.purchaseUrl) return 'Inscripción en línea no disponible';
  return `Desde ${price.format(race.price / 100)}`;
}

export default async function RacesPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; year?: string | string[] }> }) {
  const [{ races: salesRaces, unavailable }, community, { q, year: requestedYear }] = await Promise.all([
    loadPublicRaces(), loadCommunityCalendar(), searchParams,
  ]);
  const communityRaces = Array.isArray(community) ? community : [];
  const years = [...new Set(['2026', '2027', ...communityRaces.map(race => race.event_date.slice(0, 4)), ...salesRaces.map(race => race.date.slice(0, 4))])].sort().reverse();
  const year = typeof requestedYear === 'string' && years.includes(requestedYear) ? requestedYear : '';
  const showArchive = !year || year === '2026';
  const showCommunity = !year || (Array.isArray(community) ? year !== '2026' || communityRaces.some(race => race.event_date.startsWith(year)) : year === '2027');
  const communityLinks = new Set(communityRaces.flatMap(race => race.registrationOptions.map(option => option.eventId + ':' + race.event_date)));
  const races = salesRaces.filter(race => !communityLinks.has(race.event_id + ':' + race.date));
  const search = typeof q === 'string' ? q.trim().slice(0, 80) : '';
  const terms = calendarSearchTerms(search);
  const results = races.filter(race => (!year || race.date.startsWith(year)) && calendarMatches(terms, race.name, race.distance, race.venue, race.date, raceDate(race.date)));
  const visibleCommunityRaces = communityRaces.filter(race => (!year || race.event_date.startsWith(year)) && calendarMatches(terms, race.name, race.organizer, race.distance, race.venue, race.event_date, raceDate(race.event_date), ...race.registrationOptions.filter(option => option.eventDate === race.event_date).flatMap(option => [option.name, option.distance])));
  const registrations: Registration[] = await Promise.all(results.map(async race => ({
    ...race,
    ...(race.available > 0 && !race.sales_paused && (!race.phase || race.phase === 'scheduled')
      ? await verifyPublicRegistration({ eventId: race.event_id, slug: race.slug, date: race.date }) : registrationClosed),
  })));
  const firstCommunitySale = visibleCommunityRaces.find(race => openRegistrationOptions(race.registrationOptions).length > 0);
  const communityVerificationUnavailable = community === null || visibleCommunityRaces.some(race => race.registrationOptions.some(option => option.verificationUnavailable));
  const verificationUnavailable = communityVerificationUnavailable || registrations.some(race => race.verificationUnavailable);
  const registrationEmpty = firstCommunitySale
    ? 'Las fechas con folios se señalan en el calendario comunitario.'
    : communityVerificationUnavailable ? 'No pudimos comprobar las inscripciones del calendario comunitario.'
      : search ? `No hay inscripciones que coincidan con «${search}».` : 'Por ahora no hay inscripciones abiertas en ACTV.';
  const months = Map.groupBy(registrations, race => race.date.slice(0, 7));
  const filtersActive = Boolean(search || year);
  const clearSearch = '/carreras' + (year ? '?year=' + year : '') + '#calendar-filters';

  return (
    <PublicSite editorial compact active="/carreras">
      <EditorialCover title="Calendario de carreras" eyebrow="MATAMOROS Y ALREDEDORES" photos={calendarPhotos}>
        <a className={layout.coverLink} href="#calendar-filters">
          Consultar fechas <ArrowDown size={17} aria-hidden="true" />
        </a>
      </EditorialCover>

      <div className={styles.registrationBand}>
        <div id="calendar-filters" className={layout.wrap + ' ' + styles.calendarFilters}>
          <form method="get" action="/carreras#calendar-filters" className={styles.search}>
            <label htmlFor="race-search">Buscar en todo el calendario</label>
            <div>
              <input className="actv-control" id="race-search" name="q" type="search" placeholder="Carrera, fecha, distancia o sede" maxLength={80} defaultValue={search} />
              <div className={styles.yearField}><label htmlFor="calendar-year">Año</label><select className="actv-control" id="calendar-year" name="year" defaultValue={year}>
                <option value="">Todos los años</option>
                {years.map(value => <option key={value} value={value}>{value}</option>)}
              </select></div>
              <button data-actv-command="primary" type="submit">Buscar</button>
              {search && <Link className={layout.textLink} href={clearSearch}>Limpiar búsqueda</Link>}
            </div>
          </form>
          {filtersActive && <p className={styles.activeSearch}>Resultados {search && <>para «{search}»</>} · {year || 'Todos los años'} <Link href="/carreras#calendar-filters" className={layout.textLink}>Ver todas las fechas</Link></p>}
        </div>
        <nav className={layout.wrap + ' ' + styles.calendarNav} aria-label="Secciones del calendario">
          <a className={layout.textLink} href="#upcoming-races">Inscripciones ACTV</a>
          {showCommunity && <a className={layout.textLink} href="#calendario-comunitario">Calendario comunitario</a>}
          {showArchive && <a className={layout.textLink} href="#published-calendar">Archivo 2026</a>}
        </nav>

        <section id="upcoming-races" data-editorial-reveal className={layout.wrap + ' ' + styles.upcoming + (filtersActive && registrations.length === 0 ? ' ' + styles.compactRegistrations : '')} aria-labelledby="registration-title">
          <div className={styles.registrationIntro} data-editorial-enter>
            <h2 id="registration-title">Inscripciones ACTV</h2>
            <p>Compra tu folio para las carreras con inscripción en línea abierta.</p>
            {firstCommunitySale && (
              <a className={styles.inlineAction} href={'#community-race-' + firstCommunitySale.id}>
                Ver carreras con folios disponibles <ArrowDown size={16} aria-hidden="true" />
              </a>
            )}
          </div>
          <div className={styles.registrationList} data-editorial-enter>
            {!unavailable && verificationUnavailable && <div className={styles.notice}>
              <p role="status">No pudimos comprobar todas las inscripciones. Puedes volver a consultar.</p>
              <form action="/carreras#upcoming-races" method="get">
                {search && <input type="hidden" name="q" value={search} />}
                {year && <input type="hidden" name="year" value={year} />}
                <button className={styles.inlineAction} type="submit">Volver a cargar</button>
              </form>
            </div>}
            {!unavailable && registrations.length > 0 && <p className={styles.count}>{registrations.length} {registrations.length === 1 ? 'carrera de ACTV' : 'carreras de ACTV'}</p>}
            {unavailable ? (
              <div className={styles.notice}>
                <p role="alert">No pudimos cargar las carreras de ACTV en este momento.</p>
                <form action="/carreras#upcoming-races" method="get">
                  {search && <input type="hidden" name="q" value={search} />}
                  {year && <input type="hidden" name="year" value={year} />}
                  <button className={styles.inlineAction} type="submit">Volver a cargar</button>
                </form>
              </div>
            ) : registrations.length === 0 ? (
              (firstCommunitySale || !verificationUnavailable) && <p className={styles.notice}>{races.length === 0 || firstCommunitySale ? registrationEmpty : search ? `No hay inscripciones que coincidan con «${search}».` : 'No hay inscripciones para estas fechas.'}</p>
            ) : (
              Array.from(months, ([month, entries]) => (
                <section key={month} aria-labelledby={'race-month-' + month} className={styles.month}>
                  <h3 id={'race-month-' + month}>{monthLabel.format(new Date(month + '-01T12:00:00Z'))}</h3>
                  <ul>
                    {entries.map(race => {
                      const logistics = [
                        race.distance !== 'Por confirmar' && race.distance, race.venue, race.start_time?.slice(0, 5),
                      ].filter(Boolean).join(' · ');
                      return (
                        <li key={race.event_id} className={styles.race}>
                          <time className={styles.date} dateTime={race.date}>
                            <span className="sr-only">{raceDate(race.date)}</span>
                            <span aria-hidden="true">{race.date.slice(-2)}</span>
                            <small aria-hidden="true">{shortMonth.format(new Date(race.date + 'T12:00:00Z'))}</small>
                          </time>
                          <div className={styles.raceDetails}>
                            <h4>{race.name}</h4>
                            {logistics && <p>{logistics}</p>}
                            <p className={styles.availability}>{raceAvailability(race)}</p>
                          </div>
                          {race.purchaseUrl ? (
                            <Link href={race.purchaseUrl} data-actv-command="primary" aria-label={'Comprar folio para ' + race.name}>
                              Comprar folio <ArrowUpRight size={16} aria-hidden="true" />
                            </Link>
                          ) : (
                            <Link className={layout.textLink} href={'/carreras/' + encodeURIComponent(race.slug)}>
                              Ver carrera<span className="sr-only"> {race.name}</span> <ArrowUpRight size={16} aria-hidden="true" />
                            </Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>
        </section>
      </div>

      {showCommunity && <section data-editorial-reveal id="calendario-comunitario" className={styles.community + (filtersActive ? ' ' + styles.searchResults : '')} aria-labelledby="flyer-calendar-title">
        <PassageHeading headingId="flyer-calendar-title" title={community === 'legacy' ? 'Calendario deportivo 2027' : 'Calendario comunitario'}>
          <a className={layout.textLink} href="/historico/calendario-deportivo-matamoros-2027.png">
            {community === 'legacy' ? 'Ver cartel original' : 'Ver cartel original de 2027'} <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </PassageHeading>
        {!filtersActive && <div className={styles.communityPassage}>
          <PassagePhoto compact>
            <Image src={clubPhotos[2].src} alt={clubPhotos[2].alt} fill sizes="(max-width: 1450px) 92vw, 1340px" />
          </PassagePhoto>
          <p className={layout.wrap + ' ' + styles.photoCredit}>{clubPhotos[2].caption}</p>
        </div>}
        <div className={layout.wrap + ' ' + styles.calendarDates}>
          <span id="calendario-2027" />
          <CommunityCalendar entries={Array.isArray(community) ? visibleCommunityRaces : community} terms={terms} />
        </div>
      </section>}

      {showArchive && <section data-editorial-reveal id="published-calendar" className={styles.archive + (filtersActive ? ' ' + styles.searchResults : '')} aria-label="Calendario publicado">
        <div className={layout.wrap + ' ' + styles.calendarDates}>
          <Suspense fallback={<p className={styles.notice}>Cargando calendario publicado…</p>}>
            <PublishedCalendar terms={terms} />
          </Suspense>
        </div>
      </section>}

      <EditorialClose title="Eventos anteriores" headingId="past-races">
        <Link data-actv-command="primary" href="/eventos">Ver archivo de eventos <ArrowRight size={16} aria-hidden="true" /></Link>
        <Link className={layout.textLink} href="/nosotros">¿Quiénes somos? <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </EditorialClose>
    </PublicSite>
  );
}
