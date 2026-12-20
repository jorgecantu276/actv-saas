import Image from 'next/image';
import Link from '@/shared/ui/RouteLink';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { Suspense } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../shared/ui/public-site';
import { actvPhotography, clubPhotos } from '../../features/race-discovery/race-photography';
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
    <div className={styles.scheduleBoard}>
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
                <h3>{event.name}</h3>
                {(event.details || event.tentative || event.reference) && <p>{[event.details, event.reference && 'Cartel 2027', event.tentative && 'Fecha por confirmar'].filter(Boolean).join(' · ')}</p>}
              </div>
              {purchases.length > 0 && <div className={styles.registrationOptions}>
                {purchases.map(option => <Link key={option.eventId} className={styles.registrationLink} href={option.purchaseUrl}
                  aria-label={'Comprar folio para ' + (multiple ? registrationOptionLabel(option) + ' · ' + event.name : event.name)}>
                  {multiple ? 'Comprar folio · ' + registrationOptionLabel(option) : 'Comprar folio'} <ArrowUpRight size={16} aria-hidden="true" />
                </Link>)}
              </div>}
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
  const featuredStories = otherRaceStories.slice(0, 2);
  const moreStories = [...otherRaceStories.slice(featuredStories.length), ...additionalRaceArticles]
    .sort((first, second) => second.date.localeCompare(first.date));
  const raceStory = otherRaceStories.find(story => story.image === actvPhotography.roadRunners.src) ?? otherRaceStories[0];
  const currentArchive = featuredStories[0];

  return (
    <PublicSite editorial compact active="/inicio">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        '@context': 'https://schema.org', '@type': 'Organization', name: 'ACTV',
        url: 'https://actv.mx/inicio', logo: 'https://actv.mx/icon-public.png',
        description: 'Carreras, clubes y comunidad corredora.',
      }) }} />
      <HomeHero stories={[
        { title: currentArchive.title, photo: { src: currentArchive.image, alt: currentArchive.alt, caption: currentArchive.title, position: '50% 50%' },
          href: storyHref(currentArchive.path), label: 'Ver crónica' },
        { title: raceStory.title, photo: { src: raceStory.image, alt: raceStory.alt, caption: raceStory.title, position: '50% 56%' },
          href: storyHref(raceStory.path), label: 'Ver crónica' },
        { title: 'Clubes de Matamoros', photo: clubPhotos[1],
          href: '/clubs', label: 'Conocer los clubes' },
      ]} />

      <section className={styles.schedule} aria-labelledby="home-schedule" data-editorial-reveal>
        <div className={layout.wrap + ' ' + styles.scheduleLayout}>
          <div className={styles.scheduleIntro}>
            <h2 id="home-schedule" tabIndex={-1}>Próximos eventos</h2>
            <p>Las carreras de la comunidad en Matamoros y sus alrededores.</p>
            <Link href="/carreras#calendario-comunitario" className={styles.inlineAction}>
              Calendario completo <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
          <Suspense fallback={<div className={styles.scheduleBoard}><p className={styles.scheduleEmpty} role="status">Consultando próximas fechas…</p></div>}>
            <ScheduleBoard />
          </Suspense>
        </div>
      </section>

      <section id="race-photo-moments" className={styles.archive} aria-labelledby="race-archive-title" data-editorial-reveal>
        <div className={styles.archiveHead}>
          <div className={layout.wrap + ' ' + layout.sectionHead}>
            <h2 id="race-archive-title" className={layout.sectionTitle}>Crónicas de carrera</h2>
            <Link className={layout.textLink} href="/eventos">Archivo de eventos <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </div>
        </div>
        <article className={styles.archiveFeature} data-editorial-reveal>
          <div className={styles.archiveFeatureMedia}>
            <div className={layout.wrap + ' ' + styles.archiveFeaturePhoto}>
              <Image src="/historico/contas-meta.jpg" alt="Corredores reunidos bajo el arco de meta del 5K de los Contas"
                width={1068} height={712} sizes="(max-width: 1450px) 92vw, 1340px" />
            </div>
          </div>
          <div className={layout.wrap + ' ' + styles.archiveFeatureLayout}>
            <div className={styles.archiveFeatureCopy}>
              <p><time dateTime={feature.date}>{raceDate(feature.date)}</time> · Matamoros</p>
              <h3>Así se vivió el 5K de los Contas</h3>
            </div>
            <div className={styles.featureActions}>
              <Link className={layout.textLink} href={storyHref(feature.path) + '/fotos'}>
                Ver fotos <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
              <Link className={layout.textLink} href={storyHref(feature.path)}>Leer crónica <ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
          </div>
        </article>

        <div className={layout.wrap}>
          <ul className={styles.stories} data-editorial-reveal>
            {featuredStories.map(race => (
              <li key={race.path}>
                <Link href={storyHref(race.path)} className={styles.storyLink}>
                  <div className={styles.storyImage}>
                    <Image src={race.image} alt="" fill sizes="(max-width: 640px) 34vw, (max-width: 1450px) 21vw, 290px" />
                  </div>
                  <div className={styles.storyCopy}>
                    <time dateTime={race.date}>{raceDate(race.date)}</time>
                    <h3>{race.title}</h3>
                  </div>
                  <ArrowUpRight size={17} aria-hidden="true" className={styles.storyArrow} />
                </Link>
              </li>
            ))}
          </ul>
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
              <Image src={actvPhotography.expo.src} alt={actvPhotography.expo.alt} fill
                sizes="(max-width: 700px) 92vw, (max-width: 1450px) 48vw, 680px" />
            </div>
            <figcaption>{actvPhotography.expo.caption}</figcaption>
          </figure>
          <div className={styles.servicesCopy} data-editorial-reveal>
            <div data-editorial-enter>
              <h3>Nuestros productos</h3>
              <ul aria-label="Productos y servicios de ACTV">
                {eventProducts.map(product => <li key={product.file}>{product.title}</li>)}
              </ul>
              <div className={styles.servicesActions}>
                <Link data-actv-command="primary" href="/nosotros">Servicios para eventos <ArrowRight size={16} aria-hidden="true" /></Link>
                <Link className={layout.textLink} href="/organizadores">Organizadores <ArrowUpRight size={16} aria-hidden="true" /></Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicSite>
  );
}
