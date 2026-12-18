import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { EditorialCover } from '../_pagos/editorial-cover';
import { EditorialClose, PassageHeading, PassagePhoto } from '../_pagos/editorial-passage';
import { actvPhotography, eventPhotos } from '../_pagos/race-photography';
import { PublicSite } from '../_pagos/public-site';
import layout from '../_pagos/public-site.module.css';
import { wordpressPaths, wordpressSite } from '../inicio/wordpress-content';
import { loadPublishedEvents } from './published-events';
import styles from './events.module.css';

export const metadata: Metadata = { title: 'Eventos | ACTV' };
export const dynamic = 'force-dynamic';

type PublishedEvent = Awaited<ReturnType<typeof loadPublishedEvents>>[number];

function EventStory({ event, featured = false, showPhoto = true }: { event: PublishedEvent; featured?: boolean; showPhoto?: boolean }) {
  return (
    <article className={styles.story} data-editorial-reveal>
      {showPhoto && event.image && (
        <Link className={styles.storyPhoto} href={event.href} aria-label={event.title}>
          {/* The archived photograph belongs to this published crónica. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={event.image} srcSet={event.imageSet} sizes={featured ? "(max-width: 700px) 92vw, (max-width: 1450px) 52vw, 740px" : "(max-width: 700px) 92vw, (max-width: 1450px) 30vw, 400px"} alt={event.alt} width={featured ? 768 : 480} height={featured ? 512 : 320} loading="lazy" />
        </Link>
      )}
      <div className={styles.storyCopy} data-editorial-enter>
        <header className={styles.storyHeading}>
          <p className={styles.meta}>{[event.category && !/^(uncategorized|sin categor[ií]a)$/i.test(event.category) ? event.category : null, event.date, event.comments && !/^(no hay comentarios|no comments)$/i.test(event.comments) ? event.comments : null].filter(Boolean).join(' · ')}</p>
          <h3><Link href={event.href}>{event.title}</Link></h3>
        </header>
        {event.excerpt && <p className={styles.excerpt}>{event.excerpt}</p>}
        <div className={styles.storyLinks}>
          <Link href={event.href} className={styles.readMore} aria-label={(event.readMore || 'Leer crónica') + ' ' + event.title}>
            {event.readMore || 'Leer crónica'} <ArrowRight size={16} aria-hidden="true" />
          </Link>
          {event.galleryHref && <Link href={event.galleryHref} aria-label={'Fotos: ' + event.title}>Fotos</Link>}
          {event.resultsHref && <Link href={event.resultsHref} aria-label={'Resultados: ' + event.title}>Resultados</Link>}
        </div>
      </div>
    </article>
  );
}

export default async function EventsPage() {
  const [latest, ...archive] = await loadPublishedEvents();
  const archivePhoto = archive[0];
  return (
    <PublicSite editorial compact active="/eventos">
      <EditorialCover title="Eventos" eyebrow="TU CARRERA COMIENZA AQUÍ" photos={eventPhotos}>
        <a className={layout.coverLink} href="#ultimos-eventos">Últimos eventos <ArrowDown size={16} aria-hidden="true" /></a>
      </EditorialCover>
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
          <PassageHeading title="Crónicas" headingId="events-archive-title">
            <a className={layout.textLink} href={wordpressSite + wordpressPaths.archive}>Ver archivo original <ArrowUpRight size={16} aria-hidden="true" /></a>
          </PassageHeading>
          {archivePhoto?.image && <PassagePhoto>
            <Link href={archivePhoto.href} aria-label={archivePhoto.title}>
              {/* eslint-disable-next-line @next/next/no-img-element -- The archived WordPress photograph belongs to this crónica. */}
              <img src={archivePhoto.image} srcSet={archivePhoto.imageSet} sizes="(max-width: 1450px) 92vw, 1340px" alt={archivePhoto.alt} width={768} height={512} loading="lazy" />
            </Link>
          </PassagePhoto>}
          <div className={layout.wrap}>
            <ul className={styles.highlights}>
              {archive.slice(0, 2).map((event, index) => <li key={event.href}><EventStory event={event} showPhoto={index !== 0} /></li>)}
            </ul>
            {archive.length > 2 && <ul className={styles.list}>
              {archive.slice(2).map(event => <li key={event.href}><EventStory event={event} /></li>)}
            </ul>}
          </div>
        </section>
      )}
      <EditorialClose title="Resultados" id="resultados" headingId="event-results-title" photo={actvPhotography.runners}>
        <a className={styles.directoryLink} href="https://www.mitiempochip.com/">Consultar en Mi Tiempo Chip <ArrowUpRight size={20} aria-hidden="true" /></a>
        <Link className={styles.directoryLink} href="/carreras">Calendario <ArrowRight size={20} aria-hidden="true" /></Link>
        <a className={styles.directoryLink} href={wordpressSite + wordpressPaths.archive}>Ver archivo original <ArrowUpRight size={20} aria-hidden="true" /></a>
      </EditorialClose>
    </PublicSite>
  );
}
