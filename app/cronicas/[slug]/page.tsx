import Image from 'next/image';
import Link from 'next/link';
import { legacyStoryPaths } from '@/lib/legacy-story-paths.mjs';
import { notFound } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { PublishedCopy } from '../../_pagos/published-copy';
import { EditorialClose, PassagePhoto } from '../../_pagos/editorial-passage';
import { loadEditorial } from '../../inicio/load-editorial';
import { additionalRaceArticles, raceArchive, storyRouteSlug, wordpressSite } from '../../inicio/wordpress-content';
import { StoryMasthead } from '../story-masthead';
import { publishedStoryMedia, storyPhoto } from '../story-media';
import layout from '../../_pagos/public-site.module.css';
import styles from '../story.module.css';

const resultsIndex = { href: 'https://www.mitiempochip.com/', label: 'Consultar en Mi Tiempo Chip' };
const roadrunnersResults = {
  href: 'https://www.mitiempochip.com/index.php?catid=2&id=32%3Aroadrunners-03-23-26&view=article',
  label: 'Ver resultados 10K y punto medio',
};

export const dynamic = 'force-dynamic';

export default async function RaceStoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const story = [...raceArchive, ...additionalRaceArticles].find(item => storyRouteSlug(item.path) === slug);
  if (!story) notFound();

  const article = await loadEditorial(story.path, 'posts');
  const original = wordpressSite + story.path;
  const publishedResults = article?.results ?? [];
  const results = publishedResults.length > 0
    ? publishedResults
    : [story.path === legacyStoryPaths.roadrunners ? roadrunnersResults : resultsIndex];
  const media = publishedStoryMedia(article?.body || '', story.title);
  const photo = storyPhoto(story.path);
  const closingPhoto = media.photos[1] ?? media.photos[0] ?? photo;

  return (
    <PublicSite editorial compact active="/cronicas">
      <article className={styles.article}>
        <StoryMasthead title={article?.title || story.title} date={<time dateTime={story.date}>{raceDate(story.date)}</time>}>
          <Link className={layout.textLink} href="/eventos#cronicas"><ArrowLeft size={16} aria-hidden="true" /> Archivo de eventos</Link>
          {media.galleryLinks[0] && <Link className={layout.textLink} href={media.galleryLinks[0]}>Ver fotos <ArrowUpRight size={15} aria-hidden="true" /></Link>}
          <a className={layout.textLink} href="#resultados">Resultados <ArrowDown size={15} aria-hidden="true" /></a>
        </StoryMasthead>
        <PassagePhoto>
          <Image src={photo.src} alt={photo.alt} fill sizes="(max-width: 1450px) 92vw, 1340px" />
        </PassagePhoto>
        <div className={layout.wrap + ' ' + styles.articleBody}>
          <div className={styles.articleCopy}>
            <p className={styles.photoCredit}>{photo.caption}</p>
            {article?.archivedOn && <p className={layout.note}>Crónica conservada del sitio original (18/12/2026).</p>}
            {article && media.chapters.length > 0 ? media.chapters.map((body, index) => (
              <div className={styles.chapter} key={index} data-editorial-reveal>
                <div data-editorial-enter><PublishedCopy article={{ ...article, body }} /></div>
              </div>
            )) : <div className={styles.unavailable}><p>La crónica no está disponible en este momento.</p><a className={layout.textLink} href={original}>Leer la publicación original <ArrowUpRight size={16} aria-hidden="true" /></a></div>}
          </div>
          <aside className={styles.articleAside} aria-label="Enlaces de la crónica">
            <nav className={styles.storyIndex}>
              <h2>En esta crónica</h2>
              {media.galleryLinks.map((href, index) => <Link key={href} href={href}>{media.galleryLinks.length === 1 ? 'Ver fotos' : 'Galería ' + (index + 1)} <ArrowRight size={16} aria-hidden="true" /></Link>)}
              <a href="#resultados">Resultados <ArrowDown size={16} aria-hidden="true" /></a>
              <Link href="/eventos#cronicas">Más crónicas <ArrowRight size={16} aria-hidden="true" /></Link>
              <Link href="/carreras">Calendario <ArrowRight size={16} aria-hidden="true" /></Link>
            </nav>
          </aside>
        </div>
        <EditorialClose title="Resultados" headingId="race-results-title" id="resultados" photo={closingPhoto}>
          <div className={styles.resultsLinks}>
            {results.map(result => <a key={result.href} className={styles.resultLink} href={result.href}>
              {result.label} <ArrowUpRight size={18} aria-hidden="true" />
            </a>)}
          </div>
          <a className={layout.textLink} href={original}>{article ? 'Ver publicación original' : 'Leer la crónica en ACTV'} <ArrowUpRight size={16} aria-hidden="true" /></a>
          {article?.comments && <a className={layout.textLink} href={original + '#respond'}>Dejar un comentario <ArrowUpRight size={16} aria-hidden="true" /></a>}
        </EditorialClose>
      </article>
    </PublicSite>
  );
}
