import { resultsLabel } from '@/features/race-discovery/race-results';
import { Suspense } from 'react';
import Image from 'next/image';
import Link from '@/shared/ui/RouteLink';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { parsePublishedHtml, publishedText } from '../../features/race-discovery/editorial-dom';
import { PublicSite } from '../../shared/ui/public-site';
import { PublishedCopy } from '../../shared/ui/published-copy';
import { PublishedPhoto } from '../../shared/ui/published-photo';
import { EditorialCover } from '../../shared/ui/editorial-cover';
import { EditorialClose } from '../../shared/ui/editorial-passage';
import { actvPhotography, clubPhotos } from '../../features/race-discovery/race-photography';
import layout from '../../shared/ui/public-site.module.css';
import { loadEditorial } from '../../features/race-discovery/load-editorial';
import { wordpressPaths, wordpressSite } from '../../features/race-discovery/wordpress-content';
import { loadPublishedEvents } from '../eventos/published-events';
import { flyerCalendar2027 } from '../../features/race-discovery/flyer-calendar';
import styles from './clubs.module.css';

export const metadata: Metadata = editorialMetadata('/clubs', 'Running Clubs | ACTV', 'Conoce los clubes y la comunidad corredora.');

type PublishedEvent = Awaited<ReturnType<typeof loadPublishedEvents>>[number];

// Only names already published on the ACTV reference flyer. The operational
// directory is private and supplies no public contact information here.
const publishedClubEvents = new Set(['Roadrunners 15K', 'Club de Amigos Ciclistas', 'Club Rotaract Alianza Fronteriza', 'Imparables Running Club', 'Lobos Runners', 'Gacelas Running MX']);
const clubDates = flyerCalendar2027.flatMap(({ month, events }) => events.filter(([, name]) => publishedClubEvents.has(name)).map(([day, name]) => ({ month, day, name })));

function RaceStory({ race, featured = false, showPhoto = true }: { race: PublishedEvent; featured?: boolean; showPhoto?: boolean }) {
  return (
    <article className={styles.story} data-editorial-reveal>
      {showPhoto && race.image && <Link href={race.href} className={styles.storyPhoto} aria-label={'Leer crónica de ' + race.title}>
        <PublishedPhoto src={race.image} srcSet={race.imageSet} sizes={featured ? '(max-width: 700px) 92vw, (max-width: 1450px) 52vw, 740px' : '(max-width: 700px) 42vw, (max-width: 1450px) 27vw, 365px'} alt={race.alt} width={featured ? 768 : 480} height={featured ? 512 : 320} />
      </Link>}
      <div className={styles.storyCopy} data-editorial-enter>
        <header className={styles.storyHeading}>
          {race.date && <p className={styles.storyDate}>{race.date}</p>}
          <h3><Link href={race.href}>{race.title}</Link></h3>
        </header>
        <div className={styles.storyLinks}>
          <Link href={race.href} className={layout.textLink} aria-label={'Leer crónica de ' + race.title}>Leer crónica <ArrowRight size={16} aria-hidden="true" /></Link>
          {race.galleryHref && <Link href={race.galleryHref} className={layout.textLink} aria-label={'Ver fotos de ' + race.title}>Ver fotos <ArrowUpRight size={15} aria-hidden="true" /></Link>}
          {race.resultsHref && <a href={race.resultsHref} aria-label={resultsLabel(race.resultsHref) + ': ' + race.title}>{resultsLabel(race.resultsHref)} <ArrowUpRight size={14} aria-hidden="true" /></a>}
        </div>
      </div>
    </article>
  );
}

type ClubsArticle = ReturnType<typeof loadEditorial>;

async function ClubsCoverEyebrow({ article }: { article: ClubsArticle }) {
  return (await article)?.title || 'Running Clubs';
}

async function ClubsContent({ article: articlePromise }: { article: ClubsArticle }) {
  const [article, events] = await Promise.all([articlePromise, loadPublishedEvents()]);
  const [featuredRace, ...moreRaces] = events.slice(0, 3);
  const published = article?.body ? parsePublishedHtml(article.body) : null;
  const hasPublishedCopy = Boolean(publishedText(published).trim() || published?.querySelector('img, a[href]'));

  return (
    <>
      <div className={styles.communityBand}>
        <div className={layout.wrap}>
          <nav className={styles.clubNav} aria-label="Explorar ACTV">
            <a className={layout.textLink} href="#encuentros-clubes">Encuentros de clubes</a>
            <a className={layout.textLink} href="#ultimos-eventos">Últimos eventos</a>
            <Link className={layout.textLink} href="/nosotros">¿Quiénes somos?</Link>
          </nav>
          <section id="clubes-matamoros" className={styles.community} aria-labelledby="clubs-community-title" data-editorial-reveal>
            <div className={styles.communityCopy} data-editorial-enter>
              <h2 id="clubs-community-title">La comunidad corredora</h2>
              {article && hasPublishedCopy && <PublishedCopy article={article} />}
              {article?.heading && <p>{article.heading}</p>}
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

      <section id="encuentros-clubes" className={styles.clubDates} aria-labelledby="club-dates-title" data-editorial-reveal>
        <div className={layout.wrap + ' ' + styles.clubDatesLayout}>
          <header data-editorial-enter>
            <h2 id="club-dates-title">Encuentros de clubes</h2>
            <p>Fechas identificadas en el cartel de referencia de 2027. Consulta el calendario comunitario para ver la información actualizada.</p>
            <a className={layout.textLink} href="/historico/calendario-deportivo-matamoros-2027.png">Ver cartel de 2027 <ArrowUpRight size={16} aria-hidden="true" /></a>
          </header>
          <ul data-editorial-enter>
            {clubDates.map(({ day, month, name }) => <li key={name}>
              <span className={styles.clubDate}>{day}<small>{month}</small></span>
              <Link href={'/carreras?q=' + encodeURIComponent(name) + '&year=2027#calendar-filters'}><strong>{name}</strong><ArrowRight size={18} aria-hidden="true" /></Link>
            </li>)}
          </ul>
        </div>
      </section>

      <section id="ultimos-eventos" className={styles.archive} aria-labelledby="clubs-events-title">
        <div className={layout.wrap}>
          <div className={layout.sectionHead} data-editorial-enter>
            <h2 id="clubs-events-title" className={layout.sectionTitle}>Últimos eventos</h2>
            <Link className={layout.textLink} href="/eventos#ultimos-eventos">Ver todos los eventos <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </div>
          {featuredRace ? <div className={styles.archiveLayout}>
            <div className={styles.featuredStory}>
              <RaceStory race={featuredRace} featured />
            </div>
            <div className={styles.moreStories}>
              {moreRaces.map(race => <RaceStory key={race.href} race={race} />)}
              <Link href="/eventos#cronicas" className={styles.archiveLink}>Crónicas <ArrowRight size={19} aria-hidden="true" /></Link>
            </div>
          </div> : <p className={layout.note} role="status">El archivo de eventos no está disponible en este momento. <a href={wordpressSite + wordpressPaths.archive}>Ver publicación original</a>.</p>}
        </div>
      </section>

      <EditorialClose title="¿Quiénes somos?" headingId="clubs-about-title">
        <Link href="/nosotros" data-actv-command="primary">Conocer ACTV <ArrowRight size={17} aria-hidden="true" /></Link>
        <a className={layout.textLink} href={wordpressSite + wordpressPaths.clubs}>Ver publicación original <ArrowUpRight size={16} aria-hidden="true" /></a>
      </EditorialClose>
    </>
  );
}

export default function ClubsPage() {
  const article = loadEditorial(wordpressPaths.clubs, 'pages');
  return <PublicSite editorial compact active="/clubs">
    <EditorialCover title="Clubes de Matamoros" eyebrow={<Suspense fallback="Running Clubs"><ClubsCoverEyebrow article={article} /></Suspense>} photos={clubPhotos}>
      <a className={layout.coverLink} href="#encuentros-clubes">Encuentros de clubes <ArrowRight size={16} aria-hidden="true" /></a>
    </EditorialCover>
    <Suspense fallback={<div id="encuentros-clubes" className={layout.wrap}><p role="status" className={layout.note}>Consultando contenido publicado…</p></div>}>
      <ClubsContent article={article} />
    </Suspense>
  </PublicSite>;
}
