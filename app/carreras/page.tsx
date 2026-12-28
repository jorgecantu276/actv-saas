import Link from '@/shared/ui/RouteLink';
import { editionHref, eventEditionId } from '@/features/race-discovery/edition-paths';
import RouteSearchForm from '@/shared/ui/RouteSearchForm';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../shared/ui/public-site';
import { loadPublicRaces, type PublicRace } from '../../features/race-discovery/public-races';
import { verifyPublicRegistration } from '../../features/registration/public-registration';
import { registrationClosed, registrationVerifierForRender, type RegistrationVerification } from '@/features/registration/public-registration-policy';
import { EditorialClose, PassageHeading } from '../../shared/ui/editorial-passage';
import layout from '../../shared/ui/public-site.module.css';
import styles from '../../features/race-discovery/calendar.module.css';
import { PublishedCalendar } from '../../features/race-discovery/published-calendar-section';
import { CommunityCalendar } from '../../features/race-discovery/community-calendar-section';
import { loadCommunityCalendarMetadata, loadFlyerUrls, loadRegistrationOptions, openRegistrationOptions, type PublicRegistrationOption } from '../../features/race-discovery/public-community-calendar';
import { communityRegistrationKeys, visibleCommunityEvents } from '@/features/race-discovery/community-calendar-view';
import { calendarMatches, calendarSearchTerms } from '../../features/race-discovery/calendar-search';

export const metadata: Metadata = editorialMetadata('/carreras', 'Calendario de carreras | ACTV', 'Consulta las fechas de carreras y las inscripciones disponibles en la comunidad ACTV.');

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

type CommunityResult = { id: string; registrationOptions: PublicRegistrationOption[] }[];

async function CommunityRegistrationLink({ community }: { community: Promise<CommunityResult> }) {
  const firstSale = (await community).find(race => openRegistrationOptions(race.registrationOptions).length > 0);
  return firstSale ? <a className={styles.inlineAction} href={'#community-race-' + firstSale.id}>
    Ver carreras con folios disponibles <ArrowDown size={16} aria-hidden="true" />
  </a> : null;
}

async function RegistrationSummary({ community, registrationsPromise, communityUnavailable, unavailable, search, year, raceCount }: {
  community: Promise<CommunityResult>; registrationsPromise: Promise<Registration[]>;
  communityUnavailable: boolean; unavailable: boolean; search: string; year: string; raceCount: number;
}) {
  const [visibleCommunityRaces, registrations] = await Promise.all([community, registrationsPromise]);
  const firstCommunitySale = visibleCommunityRaces.find(race => openRegistrationOptions(race.registrationOptions).length > 0);
  const communityVerificationUnavailable = communityUnavailable || visibleCommunityRaces.some(race => race.registrationOptions.some(option => option.verificationUnavailable));
  const verificationUnavailable = communityVerificationUnavailable || registrations.some(race => race.verificationUnavailable);
  const registrationEmpty = firstCommunitySale
    ? 'Las fechas con folios se señalan en el calendario comunitario.'
    : communityVerificationUnavailable ? 'No pudimos comprobar las inscripciones del calendario comunitario.'
      : search ? `No hay inscripciones que coincidan con «${search}».` : 'Por ahora no hay inscripciones abiertas en ACTV.';
  return <>
    {!unavailable && verificationUnavailable && <div className={styles.notice}>
      <p role="status">No pudimos comprobar todas las inscripciones. Puedes volver a consultar.</p>
      <form action="/carreras#upcoming-races" method="get">
        {search && <input type="hidden" name="q" value={search} />}
        {year && <input type="hidden" name="year" value={year} />}
        <button className={styles.inlineAction} type="submit">Volver a cargar</button>
      </form>
    </div>}
    {unavailable ? (
      <div className={styles.notice}>
        <p role="alert">No pudimos cargar las carreras de ACTV en este momento.</p>
        <form action="/carreras#upcoming-races" method="get">
          {search && <input type="hidden" name="q" value={search} />}
          {year && <input type="hidden" name="year" value={year} />}
          <button className={styles.inlineAction} type="submit">Volver a cargar</button>
        </form>
      </div>
    ) : registrations.length === 0 && (
      (firstCommunitySale || !verificationUnavailable) && <p className={styles.notice}>{raceCount === 0 || firstCommunitySale ? registrationEmpty : search ? `No hay inscripciones que coincidan con «${search}».` : 'No hay inscripciones para estas fechas.'}</p>
    )}
  </>;
}

async function RaceAvailability({ race }: { race: Promise<Registration> }) {
  return <p className={styles.availability}>{raceAvailability(await race)}</p>;
}

async function RaceRegistrationAction({ race }: { race: Promise<Registration> }) {
  const verified = await race;
  return verified.purchaseUrl ? (
    <Link href={verified.purchaseUrl} data-actv-command="primary" aria-label={'Comprar folio para ' + verified.name}>
      Comprar folio <ArrowUpRight size={16} aria-hidden="true" />
    </Link>
  ) : (
    <Link className={layout.textLink} href={editionHref(eventEditionId(verified.event_id))}>
      Ver carrera<span className="sr-only"> {verified.name}</span> <ArrowUpRight size={16} aria-hidden="true" />
    </Link>
  );
}

function RegistrationRows({ races, checks }: { races: PublicRace[]; checks: Map<string, Promise<Registration>> }) {
  const months = Map.groupBy(races, race => race.date.slice(0, 7));
  return <>{Array.from(months, ([month, entries]) => (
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
                    <h4><Link href={editionHref(eventEditionId(race.event_id))}>{race.name}</Link></h4>
                    {logistics && <p>{logistics}</p>}
                    <Suspense fallback={<p className={styles.availability} role="status">Comprobando inscripción…</p>}>
                      <RaceAvailability race={checks.get(race.event_id)!} />
                    </Suspense>
                  </div>
                  <div className={styles.raceAction}>
                    <Suspense fallback={<Link className={layout.textLink} href={editionHref(eventEditionId(race.event_id))}>Ver carrera<span className="sr-only"> {race.name}</span> <ArrowUpRight size={16} aria-hidden="true" /></Link>}>
                      <RaceRegistrationAction race={checks.get(race.event_id)!} />
                    </Suspense>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
  </>;
}

async function CalendarContent({ searchParams }: { searchParams: Promise<{ q?: string | string[]; year?: string | string[]; abiertas?: string | string[] }> }) {
  const [{ races: salesRaces, unavailable }, community, { q, year: requestedYear, abiertas }] = await Promise.all([
    loadPublicRaces(), loadCommunityCalendarMetadata(), searchParams,
  ]);
  const openOnly = abiertas === '1';
  const communityRaces = Array.isArray(community) ? community : [];
  const years = [...new Set(['2026', '2027', ...communityRaces.map(race => race.event_date.slice(0, 4)), ...salesRaces.map(race => race.date.slice(0, 4))])].sort().reverse();
  const year = typeof requestedYear === 'string' && years.includes(requestedYear) ? requestedYear : '';
  const showArchive = !openOnly && (!year || year === '2026');
  const showCommunity = !year || (Array.isArray(community) ? year !== '2026' || communityRaces.some(race => race.event_date.startsWith(year)) : year === '2027');
  const communityLinks = communityRegistrationKeys(communityRaces);
  const races = salesRaces.filter(race => !communityLinks.has(race.event_id + ':' + race.date));
  const search = typeof q === 'string' ? q.trim().slice(0, 80) : '';
  const terms = calendarSearchTerms(search);
  const results = races.filter(race => (!year || race.date.startsWith(year)) && calendarMatches(terms, race.name, race.distance, race.venue, race.date, raceDate(race.date)));
  const visibleMetadata = visibleCommunityEvents(communityRaces, year, (...fields) => calendarMatches(terms, ...fields), raceDate);
  const verify = registrationVerifierForRender(verifyPublicRegistration);
  // The form and section anchors only need metadata. Verification starts now,
  // while the independently streamed results wait for authoritative evidence.
  const communityChecks = new Map(visibleMetadata.map(race => [race.id, loadRegistrationOptions(race, verify)]));
  const visibleCommunity = Promise.all(visibleMetadata.map(async race => ({ id: race.id, registrationOptions: await communityChecks.get(race.id)! })));
  const flyers = loadFlyerUrls(visibleMetadata);
  const raceChecks = new Map(results.map(race => [race.event_id, (async (): Promise<Registration> => ({
    ...race,
    ...(race.available > 0 && !race.sales_paused && (!race.phase || race.phase === 'scheduled')
      ? await verify({ eventId: race.event_id, slug: race.slug, date: race.date }) : registrationClosed),
  }))()]));
  const registrationResults = Promise.all(raceChecks.values());
  const selectedRegistrations = openOnly ? (await registrationResults).filter(race=>Boolean(race.purchaseUrl)) : results;
  const selectedCommunityIds = openOnly ? new Set((await visibleCommunity).filter(race=>openRegistrationOptions(race.registrationOptions).length).map(race=>race.id)) : null;
  const selectedCommunity = selectedCommunityIds ? visibleMetadata.filter(race=>selectedCommunityIds.has(race.id)) : visibleMetadata;
  const openVerificationFailed = openOnly && ((await registrationResults).some(race=>race.verificationUnavailable) || (await visibleCommunity).some(race=>race.registrationOptions.some(option=>option.verificationUnavailable)));
  const noOpen = openOnly && selectedRegistrations.length === 0 && selectedCommunity.length === 0;
  const filtersActive = Boolean(search || year || openOnly);
  const filterParams = new URLSearchParams();
  if (year) filterParams.set('year',year);
  if (search) filterParams.set('q',search);
  const allDates = '/carreras' + (filterParams.size ? '?' + filterParams : '') + '#calendar-filters';
  filterParams.set('abiertas','1');
  const openDates = '/carreras?' + filterParams + '#calendar-filters';
  const clearSearch = '/carreras' + (year ? '?year=' + year : '') + '#calendar-filters';

  return (<>
      <div className={styles.registrationBand}>
        <div id="calendar-filters" className={layout.wrap + ' ' + styles.calendarFilters}>
          <RouteSearchForm key={`${year}:${search}`} action="/carreras#calendar-filters" className={styles.search} prefetch={false}>
            <label htmlFor="race-search">Buscar en todo el calendario</label>
            {openOnly && <input type="hidden" name="abiertas" value="1" />}
            <div>
              <input className="actv-control" id="race-search" name="q" type="search" placeholder="Carrera, fecha, distancia o sede" maxLength={80} defaultValue={search} />
              <div className={styles.yearField}><label htmlFor="calendar-year">Año</label><select className="actv-control" id="calendar-year" name="year" defaultValue={year}>
                <option value="">Todos los años</option>
                {years.map(value => <option key={value} value={value}>{value}</option>)}
              </select></div>
              <button data-actv-command="primary" type="submit">Buscar</button>
              {search && <Link className={layout.textLink} href={clearSearch}>Limpiar búsqueda</Link>}
            </div>
          </RouteSearchForm>
          <nav aria-label="Disponibilidad" className="flex flex-wrap gap-4 my-3"><Link href={openDates} aria-current={openOnly ? 'page' : undefined} className={layout.textLink}>Con inscripción abierta</Link><Link href={allDates} aria-current={!openOnly ? 'page' : undefined} className={layout.textLink}>Todas las fechas</Link></nav>
          {filtersActive && <p className={styles.activeSearch}>Resultados {search && <>para «{search}»</>} · {year || 'Todos los años'} <Link href="/carreras#calendar-filters" className={layout.textLink}>Ver todas las fechas</Link></p>}
        </div>
        <nav className={layout.wrap + ' ' + styles.calendarNav} aria-label="Secciones del calendario">
          <a className={layout.textLink} href="#upcoming-races">Inscripciones ACTV</a>
          {showCommunity && <a className={layout.textLink} href="#calendario-comunitario">Calendario comunitario</a>}
          {showArchive && <a className={layout.textLink} href="#published-calendar">Archivo 2026</a>}
        </nav>

        <section id="upcoming-races" data-editorial-reveal className={layout.wrap + ' ' + styles.upcoming + (filtersActive && results.length === 0 ? ' ' + styles.compactRegistrations : '')} aria-labelledby="registration-title">
          <div className={styles.registrationIntro} data-editorial-enter>
            <h2 id="registration-title">Inscripciones ACTV</h2>
            <p>Consulta el estado de inscripción y los detalles de cada carrera.</p>
            <Suspense fallback={null}><CommunityRegistrationLink community={visibleCommunity} /></Suspense>
          </div>
          <div className={styles.registrationList} data-editorial-enter>
            {!unavailable && selectedRegistrations.length > 0 && <p className={styles.count}>{selectedRegistrations.length} {selectedRegistrations.length === 1 ? 'carrera de ACTV' : 'carreras de ACTV'}</p>}
            <Suspense fallback={results.length ? null : <p className={styles.notice} role="status">Comprobando inscripciones…</p>}>
              <RegistrationSummary community={visibleCommunity} registrationsPromise={registrationResults}
                communityUnavailable={community === null} unavailable={unavailable} search={search} year={year} raceCount={races.length} />
            </Suspense>
            {noOpen && <p className={styles.notice} role="status">{openVerificationFailed || unavailable ? 'No pudimos verificar la disponibilidad.' : 'Sin inscripciones abiertas por ahora.'}</p>}
            {!unavailable && <RegistrationRows races={selectedRegistrations} checks={raceChecks} />}
          </div>
        </section>
      </div>

      {showCommunity && <section data-editorial-reveal id="calendario-comunitario" className={styles.community + (filtersActive ? ' ' + styles.searchResults : '')} aria-labelledby="flyer-calendar-title">
        <PassageHeading headingId="flyer-calendar-title" title={community === 'legacy' ? 'Calendario deportivo 2027' : 'Calendario comunitario'}>
          <a className={layout.textLink} href="/historico/calendario-deportivo-matamoros-2027.png">
            {community === 'legacy' ? 'Ver cartel original' : 'Ver cartel original de 2027'} <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </PassageHeading>
        <div className={layout.wrap + ' ' + styles.calendarDates}>
          <span id="calendario-2027" />
          <CommunityCalendar entries={Array.isArray(community) ? selectedCommunity : openOnly ? [] : community} terms={terms} checks={communityChecks} flyers={flyers} />
        </div>
      </section>}

      {showArchive && <section data-editorial-reveal id="published-calendar" className={styles.archive + (filtersActive ? ' ' + styles.searchResults : '')} aria-label="Calendario publicado">
        <div className={layout.wrap + ' ' + styles.calendarDates}>
          <Suspense fallback={<p className={styles.notice}>Cargando calendario publicado…</p>}>
            <PublishedCalendar terms={terms} />
          </Suspense>
        </div>
      </section>}

    </>);
}

export default function RacesPage({ searchParams }: { searchParams: Promise<{ q?: string | string[]; year?: string | string[]; abiertas?: string | string[] }> }) {
  return (
    <PublicSite editorial compact active="/carreras">
      <header className={styles.calendarHeading}>
        <div className={layout.wrap}>
          <p>Matamoros y alrededores</p>
          <h1>Calendario de carreras</h1>
          <div>Encuentra fechas, distancias y carreras con inscripción en línea.</div>
        </div>
      </header>

      <Suspense fallback={<div id="calendar-filters" className={layout.wrap + ' ' + styles.upcoming + ' ' + layout.loadingPanel} aria-busy="true"><p role="status" className={styles.notice}>Consultando calendario e inscripciones…</p></div>}>
        <CalendarContent searchParams={searchParams} />
      </Suspense>
      <EditorialClose title="Eventos anteriores" headingId="past-races">
        <Link data-actv-command="primary" href="/eventos">Ver archivo de eventos <ArrowRight size={16} aria-hidden="true" /></Link>
        <Link className={layout.textLink} href="/nosotros">¿Quiénes somos? <ArrowUpRight size={16} aria-hidden="true" /></Link>
      </EditorialClose>
    </PublicSite>
  );
}
