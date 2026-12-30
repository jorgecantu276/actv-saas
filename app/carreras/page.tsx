import Link from '@/shared/ui/RouteLink';
import { editionHref, eventEditionId } from '@/features/race-discovery/edition-paths';
import { CalendarFilters } from '@/features/race-discovery/calendar-filters';
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../shared/ui/public-site';
import { loadPublicRaces, type PublicRace } from '../../features/race-discovery/public-races';
import { verifyPublicRegistration } from '../../features/registration/public-registration';
import { registrationClosed, registrationVerifierForRender, type RegistrationVerification } from '@/features/registration/public-registration-policy';
import { EditorialClose } from '../../shared/ui/editorial-passage';
import layout from '../../shared/ui/public-site.module.css';
import styles from '../../features/race-discovery/calendar.module.css';
import { PublishedCalendar } from '../../features/race-discovery/published-calendar-section';
import { flyerRows, FlyerSource } from '@/features/race-discovery/flyer-calendar-section';
import { CalendarMonths, communityRows, type CalendarEntry } from '../../features/race-discovery/community-calendar-section';
import { loadCommunityCalendarMetadata, loadFlyerUrls, loadRegistrationOptions, openRegistrationOptions } from '../../features/race-discovery/public-community-calendar';
import { communityRegistrationKeys, visibleCommunityEvents } from '@/features/race-discovery/community-calendar-view';
import { calendarMatches, calendarSearchTerms } from '../../features/race-discovery/calendar-search';

export const metadata: Metadata = editorialMetadata('/carreras', 'Calendario de carreras | ACTV', 'Consulta las fechas de carreras y las inscripciones disponibles en la comunidad ACTV.');

const weekday = new Intl.DateTimeFormat('es-MX', { weekday: 'short', timeZone: 'UTC' });
const price = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

type Registration = PublicRace & RegistrationVerification;

function raceAvailability(race: Registration) {
  if (race.phase === 'cancelled') return 'Cancelada';
  if (race.phase === 'postponed') return 'Aplazada';
  if (race.sales_paused) return 'Inscripciones pausadas';
  if (race.available <= 0) return 'Sin lugares disponibles';
  if (race.verificationUnavailable) return 'No pudimos comprobar la inscripción en línea';
  if (!race.purchaseUrl) return 'Sin venta en ACTV';
  return `Desde ${price.format(race.price / 100)}`;
}

async function RaceAvailability({ race }: { race: Promise<Registration> }) {
  const verified = await race;
  return <p className={styles.availability} data-price={Boolean(verified.purchaseUrl) || undefined}>{raceAvailability(verified)}</p>;
}

async function RaceRegistrationAction({ race }: { race: Promise<Registration> }) {
  const verified = await race;
  return verified.purchaseUrl ? (
    <Link href={verified.purchaseUrl} data-actv-command="primary" aria-label={'Comprar folio para ' + verified.name}>
      Comprar<span className={styles.folioSuffix}> folio</span> <ArrowUpRight size={16} aria-hidden="true" />
    </Link>
  ) : (
    <Link className={layout.textLink} href={editionHref(eventEditionId(verified.event_id))}>
      Ver carrera<span className="sr-only"> {verified.name}</span> <ArrowUpRight size={16} aria-hidden="true" />
    </Link>
  );
}

function registrationRows(races: PublicRace[], checks: Map<string, Promise<Registration>>): CalendarEntry[] {
  return races.map(race => {
    const logistics = [
      race.distance !== 'Por confirmar' && race.distance, race.venue, race.start_time?.slice(0, 5),
    ].filter(Boolean).join(' · ');
    return { date: race.date, hasRegistration: true, row: (
      <li key={'event-' + race.event_id} className={styles.publishedRace + ' ' + styles.communityRace}>
        <time dateTime={race.date} aria-label={raceDate(race.date)}>{race.date.slice(-2)}<small>{weekday.format(new Date(race.date))}</small></time>
        <div className={styles.raceDetails}>
          <h3><Link className={styles.editionLink} href={editionHref(eventEditionId(race.event_id))}>{race.name}</Link></h3>
          {logistics && <p>{logistics}</p>}
          <Suspense fallback={<p className={styles.availability} role="status">Comprobando inscripción…</p>}>
            <RaceAvailability race={checks.get(race.event_id)!} />
          </Suspense>
        </div>
        <div className={styles.communityActions}>
          <Suspense fallback={<Link className={layout.textLink} href={editionHref(eventEditionId(race.event_id))}>Ver carrera<span className="sr-only"> {race.name}</span> <ArrowUpRight size={16} aria-hidden="true" /></Link>}>
            <RaceRegistrationAction race={checks.get(race.event_id)!} />
          </Suspense>
        </div>
      </li>
    ) };
  });
}

type CalendarParams = { q?: string; year?: string; abiertas?: string; mes?: string; distancia?: string };
const monthName = new Intl.DateTimeFormat('es-MX', { month: 'long', timeZone: 'UTC' });
const months = Array.from({ length: 12 }, (_, index) => monthName.format(new Date(Date.UTC(2027, index, 1))));
const distances = ['5K', '10K', '21K', '42K'];

async function CalendarContent({ searchParams }: { searchParams: Promise<CalendarParams> }) {
  const [{ races: salesRaces, unavailable }, community, { q, year: requestedYear, abiertas, mes, distancia }] = await Promise.all([
    loadPublicRaces(), loadCommunityCalendarMetadata(), searchParams,
  ]);
  const openOnly = abiertas === '1';
  const communityRaces = Array.isArray(community) ? community : [];
  const years = [...new Set(['2026', '2027', ...communityRaces.map(race => race.event_date.slice(0, 4)), ...salesRaces.map(race => race.date.slice(0, 4))])].sort().reverse();
  const year = typeof requestedYear === 'string' && years.includes(requestedYear) ? requestedYear : '';
  const showArchive = !openOnly && (!year || year === '2026');
  const communityLinks = communityRegistrationKeys(communityRaces);
  const races = salesRaces.filter(race => !communityLinks.has(race.event_id + ':' + race.date));
  const search = typeof q === 'string' ? q.trim().slice(0, 80) : '';
  const month = typeof mes === 'string' && months.includes(mes) ? mes : '';
  const distance = typeof distancia === 'string' && distances.includes(distancia) ? distancia : '';
  const terms = calendarSearchTerms([search, month, distance].join(' '));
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
  const filtersActive = Boolean(terms.length || year || openOnly);
  const useFlyer = !openOnly && !Array.isArray(community) && (!year || year === '2027');
  const entries = [
    ...registrationRows(selectedRegistrations, raceChecks),
    ...communityRows(selectedCommunity, communityChecks, flyers),
    ...(useFlyer ? flyerRows(terms) : []),
  ];
  const filterParams = new URLSearchParams();
  if (year) filterParams.set('year', year);
  if (search) filterParams.set('q', search);
  if (month) filterParams.set('mes', month);
  if (distance) filterParams.set('distancia', distance);
  const datesPath = '/carreras' + (filterParams.size ? '?' + filterParams : '');
  const openParams = new URLSearchParams(filterParams);
  openParams.set('abiertas', '1');
  const openPath = '/carreras?' + openParams;
  const allDates = datesPath + '#calendar-filters';
  const openDates = openPath + '#calendar-filters';
  const retryHref = openOnly ? openPath : datesPath;
  const incomplete = unavailable || community === null || openVerificationFailed;

  const emptyState = !entries.length && !incomplete ? <div className={styles.emptyDates} role="status">
    <h2>{openOnly ? 'Sin inscripciones abiertas' : filtersActive ? 'Sin coincidencias en la agenda' : 'Aún no hay fechas en la agenda'}</h2>
    {openOnly && <p>{visibleMetadata.length + results.length
      ? 'Las carreras de estas fechas no tienen inscripciones abiertas en ACTV.'
      : 'Prueba con otra fecha o quita los filtros.'}</p>}
    {openOnly && <Link className={layout.textLink} href={allDates}>
      Ver todas las fechas <ArrowRight size={16} aria-hidden="true" />
    </Link>}
  </div> : null;

  return (<>
      <div className={styles.registrationBand}>
        <div id="calendar-filters" className={layout.wrap + ' ' + styles.calendarFilters}>
          <CalendarFilters key={retryHref} search={search} filters={[month, year, distance, openOnly].filter(Boolean).length}
            availability={
              <nav id="availability-options" aria-label="Disponibilidad" className={styles.availabilityTabs}>
                <Link href={allDates} aria-current={!openOnly ? 'page' : undefined}>Todas las fechas</Link>
                <Link href={openDates} aria-current={openOnly ? 'page' : undefined}>Con inscripción abierta</Link>
              </nav>
            }>
            {openOnly && <input type="hidden" name="abiertas" value="1" />}
            <div id="calendar-options" className={styles.selectors}>
              <select aria-label="Mes" className="actv-control" name="mes" defaultValue={month}>
                <option value="">Mes</option>
                {months.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
              <select aria-label="Año" className="actv-control" name="year" defaultValue={year}>
                <option value="">Año</option>
                {years.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
              <select aria-label="Distancia" className="actv-control" name="distancia" defaultValue={distance}>
                <option value="">Km</option>
                {distances.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </div>
          </CalendarFilters>
          {filtersActive && <p className={styles.activeSearch} role="status">
            <span><span className={styles.summaryPrefix}>Resultados{search && ' para'} </span>{[search && '«' + search + '»', month, year, distance, openOnly && 'Inscripción abierta'].filter(Boolean).join(' · ')}</span>
            <Link href="/carreras#calendar-filters" className={layout.textLink}>Quitar filtros</Link>
          </p>}
        </div>
      </div>
      <section id="upcoming-races" className={layout.wrap + ' ' + styles.agenda} aria-label="Carreras por fecha">
        <span id="calendario-comunitario" /><span id="calendario-2027" />
        {incomplete && <p role="alert" className={styles.notice}>
          {unavailable && 'No pudimos cargar las carreras de ACTV en este momento. '}
          {community === null && 'El calendario comunitario no está disponible en este momento. '}
          {openVerificationFailed && 'No pudimos verificar todas las inscripciones. '}
          <a className={layout.textLink} href={retryHref}>Volver a cargar</a>
        </p>}
        {entries.length > 0 && <>
          <h2 className="sr-only">{entries.length} {entries.length === 1 ? 'evento' : 'eventos'}{openOnly && ' con inscripción abierta'}</h2>
          <CalendarMonths entries={entries} expanded={filtersActive} />
        </>}
        {!showArchive && emptyState}
        {useFlyer && entries.length > 0 && <FlyerSource />}
        {!openOnly && entries.length > 0 && (!year || year === '2027') && <a className={layout.textLink} href="/historico/calendario-deportivo-matamoros-2027.png">
          Ver cartel original de 2027 <ArrowUpRight size={16} aria-hidden="true" />
        </a>}
      </section>

      {showArchive && <section data-editorial-reveal id="published-calendar" className={styles.archive + (filtersActive ? ' ' + styles.searchResults : '')} aria-label="Calendario publicado">
        <div className={layout.wrap + ' ' + styles.calendarDates}>
          <Suspense fallback={<p className={styles.notice}>Cargando calendario publicado…</p>}>
            <PublishedCalendar terms={terms} empty={emptyState} />
          </Suspense>
        </div>
      </section>}

    </>);
}

export default function RacesPage({ searchParams }: { searchParams: Promise<CalendarParams> }) {
  return (
    <PublicSite editorial compact active="/carreras">
      <header className={styles.calendarHeading}>
        <div className={layout.wrap}>
          <p>Matamoros y alrededores</p>
          <h1>Calendario<span> de carreras</span></h1>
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
