import Image from 'next/image';
import { editionHref } from '@/features/race-discovery/edition-paths';
import Link from '@/shared/ui/RouteLink';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { Suspense } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../shared/ui/public-site';
import { actvPhotography } from '../../features/race-discovery/race-photography';
import { HomeHero } from '../../features/race-discovery/home-hero';
import { loadHomeSchedule } from '../../features/race-discovery/home-schedule';
import { openRegistrationOptions, registrationOptionLabel } from '../../features/race-discovery/public-community-calendar';
import { additionalRaceArticles, eventProducts, raceArchive, storyHref } from '../../features/race-discovery/wordpress-content';
import layout from '../../shared/ui/public-site.module.css';
import styles from '../../features/race-discovery/home.module.css';

export const metadata: Metadata = editorialMetadata('/inicio', 'ACTV | Carreras en Matamoros', 'Descubre carreras en Matamoros, compra tu folio y guarda tus asistencias en Mi ACTV.');
export const dynamic = 'force-dynamic';

const months = new Intl.DateTimeFormat('es-MX', { month: 'short', timeZone: 'UTC' });

async function ScheduleBoard() {
  const { next, hasOpenRegistration, salesUnavailable, calendarUnavailable } = await loadHomeSchedule();
  return (
    <div className={styles.scheduleBoard} data-editorial-enter>
      {next.length > 0 && (
        <ul>
          {next.map(event => {
            const purchases = openRegistrationOptions(event.registrationOptions);
            const multiple = (event.registrationOptions?.length ?? 0) > 1;
            return <li key={event.id} data-multiple-registrations={multiple || undefined}>
              <time dateTime={event.date} className={styles.eventDate}>
                <span className="sr-only">{raceDate(event.date)}</span>
                <span aria-hidden="true">{event.date.slice(-2)}</span>
                <small aria-hidden="true">{months.format(new Date(event.date + 'T12:00:00Z'))}</small>
              </time>
              <div className={styles.scheduleRace}>
                <p className={styles.scheduleStatus} data-open={purchases.length > 0 || undefined}>{purchases.length > 0 ? 'Inscripciones abiertas' : event.tentative ? 'Fecha por confirmar' : 'Calendario comunitario'}</p>
                <h3>{purchases.length ? <Link href={editionHref(event.id)}>{event.name}</Link> : event.name}</h3>
                {(event.details || event.tentative || event.reference) && <p>{[event.details, event.reference && 'Cartel 2027', event.tentative && 'Fecha por confirmar'].filter(Boolean).join(' · ')}</p>}
              </div>
              {purchases.length > 0 ? <div className={styles.registrationOptions}>
                {purchases.map(option => <Link key={option.eventId} className={styles.registrationLink} href={option.purchaseUrl}
                  aria-label={'Comprar folio para ' + (multiple ? registrationOptionLabel(option) + ' · ' + event.name : event.name)}>
                  {multiple ? 'Comprar folio · ' + registrationOptionLabel(option) : 'Comprar folio'} <ArrowUpRight size={16} aria-hidden="true" />
                </Link>)}
              </div> : <Link href={editionHref(event.id)} className={styles.eventDetailsLink} aria-label={'Ver edición de ' + event.name}>Ver edición <ArrowUpRight size={16} aria-hidden="true" /></Link>}
            </li>;
          })}
        </ul>
      )}
      {next.length === 0 && <p className={styles.scheduleEmpty}>
        {calendarUnavailable ? 'El calendario no está disponible en este momento.' : 'Por ahora no hay próximas fechas publicadas.'}
      </p>}
      {next.some(event => event.reference) && <p className={styles.salesNote}>Fechas del cartel de referencia, sujetas a cambios.</p>}
      {salesUnavailable && <p className={styles.salesNote} role="status">{hasOpenRegistration ? 'No pudimos comprobar todas las inscripciones de ACTV.' : 'No pudimos comprobar las inscripciones de ACTV.'} <Link href="/carreras#upcoming-races">Volver a consultar</Link></p>}
      {!hasOpenRegistration && !salesUnavailable && <p className={styles.salesNote}>Por ahora no hay inscripciones abiertas en ACTV.</p>}
    </div>
  );
}

export default function PublicHome() {
  const [feature, ...otherRaceStories] = raceArchive;
  const featuredStories = otherRaceStories.filter(story => story.image !== '/historico/yageo-kemet-5k.jpg').slice(0, 2);
  const featuredPaths = new Set(featuredStories.map(story => story.path));
  const moreStories = [...otherRaceStories.filter(story => !featuredPaths.has(story.path)), ...additionalRaceArticles]
    .sort((first, second) => second.date.localeCompare(first.date));
  const products = <ul aria-label="Productos y servicios de ACTV">
    {eventProducts.map(product => <li key={product.file}>{product.title}</li>)}
  </ul>;
  return (
    <PublicSite editorial compact active="/inicio">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        '@context': 'https://schema.org', '@type': 'Organization', name: 'ACTV',
        url: 'https://actv.mx/inicio', logo: 'https://actv.mx/icon-public.png',
        description: 'Carreras, clubes y comunidad corredora.',
      }) }} />
      <HomeHero />

      <section className={styles.schedule} aria-labelledby="home-schedule" data-editorial-reveal>
        <div className={layout.wrap + ' ' + styles.scheduleLayout}>
          <div className={styles.scheduleIntro} data-editorial-enter>
            <h2 id="home-schedule" tabIndex={-1}>Tu próxima carrera</h2>
            <p>Próximas fechas en Matamoros y sus alrededores.</p>
            <Link href="/carreras#calendario-comunitario" className={styles.inlineAction}>
              Calendario completo <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <Suspense fallback={<div className={styles.scheduleBoard} data-opening-schedule aria-busy="true" data-editorial-enter><p className={styles.scheduleEmpty} role="status">Consultando próximas fechas…</p></div>}>
            <ScheduleBoard />
          </Suspense>
        </div>
      </section>

      <section className={styles.passportPromo} aria-labelledby="passport-promo-title" data-editorial-reveal>
        <div className={layout.wrap + ' ' + styles.passportPromoInner} data-editorial-enter-children>
          <div><h2 id="passport-promo-title">Tu historia en Mi ACTV</h2>
            <p>Guarda tus asistencias confirmadas y conecta con tu comunidad corredora.</p>
            <Link data-actv-command="secondary" href="/mi-actv">Entrar a Mi ACTV <ArrowRight size={18} aria-hidden="true" /></Link>
          </div>
          <div className={styles.passportVisual}>
            <Image src={actvPhotography.podium.src} alt={actvPhotography.podium.alt} width={680} height={440} sizes="(max-width: 760px) 100vw, 45vw" />
            <div className={styles.passportMock} aria-hidden="true"><span>ACTV</span><strong>Mi pasaporte<br />de carreras</strong><small>Asistencias confirmadas</small></div>
          </div>
        </div>
      </section>

      <section id="race-photo-moments" className={styles.archive} aria-labelledby="race-archive-title" data-editorial-reveal>
        <div className={styles.archiveHead}>
          <div className={layout.wrap + ' ' + layout.sectionHead}>
            <h2 id="race-archive-title" className={layout.sectionTitle}>Momentos ACTV</h2>
            <Link className={layout.textLink} href="/eventos">Archivo de eventos <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </div>
        </div>
        <div className={layout.wrap + ' ' + styles.editorialStories}>
          <article className={styles.storyLead} data-editorial-enter>
            <Image src="/historico/contas-meta.jpg" alt="Corredores reunidos bajo el arco de meta del 5K de los Contas"
              fill sizes="(max-width: 760px) 92vw, 58vw" />
            <div className={styles.storyLeadContent}>
              <time dateTime={feature.date}>{raceDate(feature.date)}</time>
              <h3>Así se vivió el 5K de los Contas</h3>
              <div className={styles.storyLeadActions}>
                <Link href={storyHref(feature.path) + '/fotos'}>Ver fotos <ArrowUpRight size={16} aria-hidden="true" /></Link>
                <Link href={storyHref(feature.path)}>Leer crónica <ArrowRight size={16} aria-hidden="true" /></Link>
              </div>
            </div>
          </article>
          <div className={styles.storyColumn} data-editorial-enter-children>
            {featuredStories.map(race => <article key={race.path}>
              <Link href={storyHref(race.path)} className={styles.storyTile}>
                <figure><Image src={race.image} alt={race.alt} fill sizes="(max-width: 360px) 4.75rem, (max-width: 760px) 5.5rem, 30vw" /></figure>
                <div><time dateTime={race.date}>{raceDate(race.date)}</time><h3>{race.title}</h3></div>
                <ArrowUpRight size={20} aria-hidden="true" />
              </Link>
            </article>)}
          </div>
        </div>
        <div className={layout.wrap}>
          <details className={styles.otherStories}>
            <summary data-actv-disclosure>Más crónicas de 2026 <ArrowDown size={17} data-actv-chevron aria-hidden="true" /></summary>
            <ul>
              {moreStories.map(race => (
                <li key={race.path}>
                  <time dateTime={race.date}>{raceDate(race.date)}</time>
                  <Link href={storyHref(race.path)}>{race.title}</Link>
                </li>
              ))}
            </ul>
          </details>
        </div>
      </section>

      <section className={styles.services} aria-labelledby="home-organizers" data-editorial-reveal data-editorial-exit>
        <div className={layout.wrap + ' ' + styles.servicesLayout}>
          <header className={styles.servicesHeading} data-editorial-enter>
            <h2 id="home-organizers">¿Estás organizando una carrera?</h2>
          </header>
          <figure className={styles.servicesFigure}>
            <div className={styles.servicesPhoto}>
              <Image src={actvPhotography.norteno.src} alt={actvPhotography.norteno.alt} fill
                sizes="(max-width: 760px) 92vw, (max-width: 1450px) 48vw, 680px" />
            </div>
            <figcaption>{actvPhotography.norteno.caption}</figcaption>
          </figure>
          <div className={styles.servicesCopy} data-editorial-reveal>
            <div data-editorial-enter>
              <div className={styles.servicesCatalog}><h3>Nuestros productos</h3>{products}</div>
              <details className={styles.servicesProducts}>
                <summary data-actv-disclosure>Productos y servicios <ArrowDown size={18} data-actv-chevron aria-hidden="true" /></summary>
                {products}
              </details>
              <div className={styles.servicesActions}>
                <Link data-actv-command="secondary" href="/nosotros">Servicios para eventos <ArrowRight size={16} aria-hidden="true" /></Link>
                <Link className={layout.textLink} href="/organizadores">Organizadores <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicSite>
  );
}
