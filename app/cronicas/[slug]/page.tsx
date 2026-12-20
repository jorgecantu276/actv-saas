import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { Suspense } from 'react';
import Image from 'next/image';
import Link from '@/shared/ui/RouteLink';
import { legacyStoryPaths } from '@/features/race-discovery/legacy-story-paths.mjs';
import { notFound } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../../shared/ui/public-site';
import { PublishedCopy } from '../../../shared/ui/published-copy';
import { EditorialClose, PassagePhoto } from '../../../shared/ui/editorial-passage';
import { loadEditorial } from '../../../features/race-discovery/load-editorial';
import { additionalRaceArticles, raceArchive, storyRouteSlug, wordpressSite } from '../../../features/race-discovery/wordpress-content';
import { StoryMasthead } from '../story-masthead';
import { publishedStoryMedia, storyPhoto } from '../story-media';
import layout from '../../../shared/ui/public-site.module.css';
import styles from '../story.module.css';

const resultsIndex = { href: 'https://www.mitiempochip.com/', label: 'Consultar en Mi Tiempo Chip' };
const roadrunnersResults = {
  href: 'https://www.mitiempochip.com/index.php?catid=2&id=32%3Aroadrunners-03-23-26&view=article',
  label: 'Ver resultados 10K y punto medio',
};


type Story = (typeof raceArchive | typeof additionalRaceArticles)[number];

type StoryArticle = ReturnType<typeof loadEditorial>;

async function StoryTitle({ article, title }: { article: StoryArticle; title: string }) {
  return (await article)?.title || title;
}

async function StoryGalleryLink({ article, title }: { article: StoryArticle; title: string }) {
  const media = publishedStoryMedia((await article)?.body || '', title);
  return media.galleryLinks[0] && <Link className={layout.textLink} href={media.galleryLinks[0]}>Ver fotos <ArrowUpRight size={15} aria-hidden="true" /></Link>;
}

async function RaceStoryContent({ story, article: articlePromise }: { story: Story; article: StoryArticle }) {
  const article = await articlePromise;
  const original = wordpressSite + story.path;
  const publishedResults = article?.results ?? [];
  const results = publishedResults.length > 0
    ? publishedResults
    : [story.path === legacyStoryPaths.roadrunners ? roadrunnersResults : resultsIndex];
  const media = publishedStoryMedia(article?.body || '', story.title);
  const photo = storyPhoto(story.path);

  return (
    <>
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
        <EditorialClose title="Resultados" headingId="race-results-title" id="resultados">
          <div className={styles.resultsLinks}>
            {results.map(result => <a key={result.href} className={styles.resultLink} href={result.href}>
              {result.label} <ArrowUpRight size={18} aria-hidden="true" />
            </a>)}
          </div>
          <a className={layout.textLink} href={original}>{article ? 'Ver publicación original' : 'Leer la crónica en ACTV'} <ArrowUpRight size={16} aria-hidden="true" /></a>
          {article?.comments && <a className={layout.textLink} href={original + '#respond'}>Dejar un comentario <ArrowUpRight size={16} aria-hidden="true" /></a>}
        </EditorialClose>
    </>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const story = [...raceArchive, ...additionalRaceArticles].find(item => storyRouteSlug(item.path) === slug);
  if (!story) return { robots: { index: false, follow: false } };
  return editorialMetadata('/cronicas/' + encodeURIComponent(slug), story.title + ' | ACTV', 'Crónica y fotografías de la comunidad corredora de ACTV.');
}

export default async function RaceStoryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const story = [...raceArchive, ...additionalRaceArticles].find(item => storyRouteSlug(item.path) === slug);
  if (!story) notFound();
  const article = loadEditorial(story.path, 'posts');
  const photo = storyPhoto(story.path);

  return <PublicSite editorial compact active="/cronicas">
    <article className={styles.article}>
      <StoryMasthead title={<Suspense fallback={story.title}><StoryTitle article={article} title={story.title} /></Suspense>} date={<time dateTime={story.date}>{raceDate(story.date)}</time>}>
        <Link className={layout.textLink} href="/eventos#cronicas"><ArrowLeft size={16} aria-hidden="true" /> Archivo de eventos</Link>
        <Suspense fallback={null}><StoryGalleryLink article={article} title={story.title} /></Suspense>
        <a className={layout.textLink} href="#resultados">Resultados <ArrowDown size={15} aria-hidden="true" /></a>
      </StoryMasthead>
      <PassagePhoto><Image src={photo.src} alt={photo.alt} fill sizes="(max-width: 1450px) 92vw, 1340px" /></PassagePhoto>
      <Suspense fallback={<div id="resultados" className={layout.wrap}><p role="status" className={layout.note}>Consultando crónica…</p></div>}>
        <RaceStoryContent story={story} article={article} />
      </Suspense>
    </article>
  </PublicSite>;
}
