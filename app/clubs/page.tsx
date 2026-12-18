import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { load } from 'cheerio/slim';
import { PublicSite } from '../_pagos/public-site';
import { PublishedCopy } from '../_pagos/published-copy';
import { EditorialCover } from '../_pagos/editorial-cover';
import { EditorialClose, PassageHeading, PassagePhoto } from '../_pagos/editorial-passage';
import { actvPhotography, clubPhotos } from '../_pagos/race-photography';
import layout from '../_pagos/public-site.module.css';
import { loadEditorial } from '../inicio/load-editorial';
import { wordpressPaths, wordpressSite } from '../inicio/wordpress-content';
import { loadPublishedEvents } from '../eventos/published-events';
import styles from './clubs.module.css';

export const metadata: Metadata = { title: 'Running Clubs | ACTV' };
export const dynamic = 'force-dynamic';

type PublishedEvent = Awaited<ReturnType<typeof loadPublishedEvents>>[number];

function RaceStory({ race, featured = false, showPhoto = true }: { race: PublishedEvent; featured?: boolean; showPhoto?: boolean }) {
  return (
    <article className={styles.story} data-editorial-reveal>
      {showPhoto && race.image && <Link href={race.href} className={styles.storyPhoto} aria-label={'Leer crónica de ' + race.title}>
        {/* eslint-disable-next-line @next/next/no-img-element -- Published WordPress photos are also supported. */}
        <img src={race.image} srcSet={race.imageSet} sizes="(max-width: 700px) 42vw, (max-width: 1450px) 27vw, 365px" alt={race.alt} width={featured ? 768 : 480} height={featured ? 512 : 320} loading="lazy" />
      </Link>}
      <div className={styles.storyCopy} data-editorial-enter>
        <header className={styles.storyHeading}>
          {race.date && <p className={styles.storyDate}>{race.date}</p>}
          <h3><Link href={race.href}>{race.title}</Link></h3>
        </header>
        <div className={styles.storyLinks}>
          <Link href={race.href} className={layout.textLink} aria-label={'Leer crónica de ' + race.title}>Leer crónica <ArrowRight size={16} aria-hidden="true" /></Link>
          {race.galleryHref && <Link href={race.galleryHref} className={layout.textLink} aria-label={'Ver fotos de ' + race.title}>Ver fotos <ArrowUpRight size={15} aria-hidden="true" /></Link>}
          {race.resultsHref && <Link href={race.resultsHref} className={layout.textLink} aria-label={'Resultados: ' + race.title}>Resultados <ArrowUpRight size={14} aria-hidden="true" /></Link>}
        </div>
      </div>
    </article>
  );
}

export default async function ClubsPage() {
  const [article, events] = await Promise.all([loadEditorial(wordpressPaths.clubs, 'pages'), loadPublishedEvents()]);
  const [featuredRace, ...moreRaces] = events.slice(0, 3);
  const published = article?.body ? load(article.body, {}, false) : null;
  const hasPublishedCopy = Boolean(published?.root().text().trim() || published?.('img, a[href]').length);

  return (
    <PublicSite editorial compact active="/clubs">
      <EditorialCover title={article?.title || 'Running Clubs'} eyebrow={article?.heading || undefined} photos={clubPhotos}>
        <Link className={layout.coverLink} href="/carreras#calendario-comunitario">Calendario comunitario <ArrowRight size={16} aria-hidden="true" /></Link>
      </EditorialCover>

      <div className={styles.communityBand}>
        <div className={layout.wrap}>
          <nav className={styles.clubNav} aria-label="Explorar ACTV">
            <a className={layout.textLink} href="#clubes-matamoros">Clubes de Matamoros</a>
            <a className={layout.textLink} href="#ultimos-eventos">Últimos eventos</a>
            <Link className={layout.textLink} href="/nosotros">¿Quiénes somos?</Link>
          </nav>
          <section id="clubes-matamoros" className={styles.community} aria-labelledby="clubs-community-title" data-editorial-reveal>
            <div className={styles.communityCopy} data-editorial-enter>
              <h2 id="clubs-community-title">Clubes de Matamoros</h2>
              {article && hasPublishedCopy && <PublishedCopy article={article} />}
              {article?.archivedOn && <p className={layout.note}>Publicación conservada del sitio original (18/12/2026).</p>}
              <p>Matamoros y alrededores · Carreras pedestres, ciclismo y triatlón</p>
              <Link className={styles.calendarLink} href="/carreras#calendario-comunitario">
                Calendario comunitario <ArrowRight size={20} aria-hidden="true" />
              </Link>
              <Link className={styles.upcomingLink} href="/carreras">Próximos eventos <ArrowRight size={17} aria-hidden="true" /></Link>
            </div>
            <figure className={styles.communityFigure}>
              <div className={styles.communityPhoto}>
                <Image src={actvPhotography.roadRunners.src} alt={actvPhotography.roadRunners.alt} fill sizes="(max-width: 700px) 92vw, (max-width: 1450px) 56vw, 760px" />
              </div>
              <figcaption>{actvPhotography.roadRunners.caption}</figcaption>
            </figure>
          </section>
        </div>
      </div>

      <section id="ultimos-eventos" className={styles.archive} aria-labelledby="clubs-events-title">
        <PassageHeading title="Últimos eventos" headingId="clubs-events-title">
          <Link className={layout.textLink} href="/eventos#ultimos-eventos">Ver todos los eventos <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </PassageHeading>
        {featuredRace?.image && <PassagePhoto>
          <Link href={featuredRace.href} aria-label={'Leer crónica de ' + featuredRace.title}>
            {/* eslint-disable-next-line @next/next/no-img-element -- Published WordPress photos are also supported. */}
            <img src={featuredRace.image} srcSet={featuredRace.imageSet} sizes="(max-width: 1450px) 92vw, 1340px" alt={featuredRace.alt} width={768} height={512} loading="lazy" />
          </Link>
        </PassagePhoto>}
        <div className={layout.wrap}>
          {featuredRace ? <div className={styles.archiveLayout}>
            <div className={styles.featuredStory}>
              <RaceStory race={featuredRace} featured showPhoto={false} />
            </div>
            <div className={styles.moreStories}>
              {moreRaces.map(race => <RaceStory key={race.href} race={race} />)}
              <Link href="/eventos#cronicas" className={styles.archiveLink}>Crónicas <ArrowRight size={19} aria-hidden="true" /></Link>
            </div>
          </div> : <p className={layout.note} role="status">El archivo de eventos no está disponible en este momento. <a href={wordpressSite + wordpressPaths.archive}>Ver publicación original</a>.</p>}
        </div>
      </section>

      <EditorialClose title="¿Quiénes somos?" headingId="clubs-about-title" photo={actvPhotography.expo}>
        <Link href="/nosotros" data-actv-command="primary">Conocer ACTV <ArrowRight size={17} aria-hidden="true" /></Link>
        <a className={layout.textLink} href={wordpressSite + wordpressPaths.clubs}>Ver publicación original <ArrowUpRight size={16} aria-hidden="true" /></a>
      </EditorialClose>
    </PublicSite>
  );
}
