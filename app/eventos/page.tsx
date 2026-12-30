import { RaceActions } from './race-actions';
import Link from '@/shared/ui/RouteLink';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { Suspense } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { EditorialArticle } from '../../shared/ui/editorial-scroll';
import { EditorialClose } from '../../shared/ui/editorial-passage';
import { PublicSite } from '../../shared/ui/public-site';
import { PublishedPhoto } from '../../shared/ui/published-photo';
import layout from '../../shared/ui/public-site.module.css';
import { additionalRaceArticles, raceArchive, storyHref, wordpressPaths, wordpressSite } from '../../features/race-discovery/wordpress-content';
import { loadPublishedEvents } from './published-events';
import styles from './events.module.css';
import { ResultsDirectory } from './results-directory';

export const metadata: Metadata = editorialMetadata('/eventos', 'Eventos | ACTV', 'Explora crónicas, fotografías y resultados de carreras de la comunidad ACTV.');

type PublishedEvent = Awaited<ReturnType<typeof loadPublishedEvents>>[number];

function EventStory({ event, featured = false, showPhoto = true }: { event: PublishedEvent; featured?: boolean; showPhoto?: boolean }) {
  return (
    <EditorialArticle className={styles.story}>
      {showPhoto && event.image && (
        <Link className={styles.storyPhoto} href={event.href} aria-label={event.title}>
          <PublishedPhoto src={event.image} srcSet={event.imageSet} sizes={featured ? "(max-width: 700px) 92vw, (max-width: 1450px) 52vw, 740px" : "(max-width: 700px) 92vw, (max-width: 1450px) 30vw, 400px"} alt={event.alt} width={featured ? 768 : 480} height={featured ? 512 : 320} />
        </Link>
      )}
      <div className={styles.storyCopy} data-editorial-enter>
        <header className={styles.storyHeading}>
          <p className={styles.meta}><span className={styles.fullMeta}>{[event.category && !/^(uncategorized|sin categor[ií]a)$/i.test(event.category) ? event.category : null, event.date, event.comments && !/^(no hay comentarios|no comments)$/i.test(event.comments) ? event.comments : null].filter(Boolean).join(' · ')}</span><span className={styles.shortMeta}>{event.date}</span></p>
          <h3><Link href={event.href}>{event.title}</Link></h3>
        </header>
        {event.excerpt && <p className={styles.excerpt}>{event.excerpt}</p>}
        <div className={styles.storyLinks}>
          <Link href={event.href} className={styles.readMore} aria-label={(event.readMore || 'Leer crónica') + ' ' + event.title}>
            {event.readMore || 'Leer crónica'} <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {(event.galleryHref || event.resultsHref) && <RaceActions title={event.title}
            resultsHref={event.resultsHref ?? undefined} galleryHref={event.galleryHref ?? undefined} />}
        </div>
      </div>
    </EditorialArticle>
  );
}

async function EventsContent() {
  const events = await loadPublishedEvents();
  const [latest, ...archive] = events;
  const stories = new Map([...raceArchive, ...additionalRaceArticles].map(story => [storyHref(story.path), story]));
  const directory = events.flatMap(event => {
    if (!event?.resultsHref) return [];
    const story = stories.get(event.href);
    return [{
      href: event.href, title: story?.title ?? event.title, date: story?.date ?? event.date,
      resultsHref: event.resultsHref, galleryHref: event.galleryHref ?? undefined,
    }];
  });
  return (<>
      <section id="resultados" className={layout.wrap + ' ' + styles.resultDirectory} aria-labelledby="event-results-title">
        <div><h2 id="event-results-title">Resultados y fotos</h2>
          <p>Elige tu carrera y consulta los resultados en Mi Tiempo Chip.</p>
        </div>
        <ResultsDirectory events={directory} />
      </section>
      <div className={styles.featureBand}>
        <div className={layout.wrap}>
          <nav className={styles.eventNav} aria-label="Explorar ACTV">
            <a className={layout.textLink} href="#ultimos-eventos">Últimos eventos</a>
            {archive.length > 0 && <a className={layout.textLink} href="#cronicas">Crónicas</a>}
            <a className={layout.textLink} href="#resultados">Resultados</a>
            <Link className={layout.textLink} href="/carreras">Calendario <ArrowUpRight size={14} aria-hidden="true" /></Link>
          </nav>
          <section id="ultimos-eventos" className={styles.feature} aria-labelledby="latest-events-title">
            <div className={styles.featureHeading}>
              <h2 id="latest-events-title">Últimos eventos</h2>
              {archive.length > 0 && <a href="#cronicas" className={layout.textLink}>Ver más crónicas <ArrowDown size={16} aria-hidden="true" /></a>}
            </div>
            {latest ? <EventStory event={latest} featured /> : <p className={layout.note} role="status">El archivo de eventos no está disponible en este momento. <a href={wordpressSite + wordpressPaths.archive}>Ver publicación original</a>.</p>}
          </section>
        </div>
      </div>
      {archive.length > 0 && (
        <section id="cronicas" className={styles.archive} aria-labelledby="events-archive-title">
          <div className={layout.wrap}>
            <div className={layout.sectionHead} data-editorial-enter>
              <h2 id="events-archive-title" className={layout.sectionTitle}>Crónicas</h2>
              <a className={layout.textLink} href={wordpressSite + wordpressPaths.archive}>Ver archivo original <ArrowUpRight size={16} aria-hidden="true" /></a>
            </div>
            <ul className={styles.highlights}>
              {archive.slice(0, 2).map(event => <li key={event.href}><EventStory event={event} /></li>)}
            </ul>
            {archive.length > 2 && <ul className={styles.list}>
              {archive.slice(2).map(event => <li key={event.href}><EventStory event={event} /></li>)}
            </ul>}
          </div>
        </section>
      )}
    </>);
}

export default function EventsPage() {
  return (
    <PublicSite editorial compact active="/eventos">
      <header className={styles.eventsHeading}><div className={layout.wrap}>
        <p>La comunidad ACTV</p><h1>Eventos y crónicas</h1>
        <div>Revive tus carreras, encuentra tus fotos y consulta tus resultados.</div>
      </div></header>
      <Suspense fallback={<div id="ultimos-eventos" className={layout.wrap + ' ' + layout.loadingPanel} aria-busy="true"><p className={layout.note} role="status">Consultando crónicas…</p></div>}>
        <EventsContent />
      </Suspense>
      <EditorialClose title="Más carreras" headingId="events-next-title">
        <Link className={styles.directoryLink} href="/carreras">Calendario <ArrowRight size={20} aria-hidden="true" /></Link>
        <a className={styles.directoryLink} href={wordpressSite + wordpressPaths.archive}>Ver archivo original <ArrowUpRight size={20} aria-hidden="true" /></a>
      </EditorialClose>
    </PublicSite>
  );
}
