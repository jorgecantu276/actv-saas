import { raceResults, resultsLabel } from '@/features/race-discovery/race-results';
import { Suspense } from 'react';
import Link from '@/shared/ui/RouteLink';
import RouteSearchForm from '@/shared/ui/RouteSearchForm';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../../../shared/ui/public-site';
import { PassageHeading } from '../../../../shared/ui/editorial-passage';
import layout from '../../../../shared/ui/public-site.module.css';
import { loadEditorial, type PublishedGallery } from '../../../../features/race-discovery/load-editorial';
import { additionalRaceArticles, raceArchive, storyHref, storyRouteSlug, wordpressSite } from '../../../../features/race-discovery/wordpress-content';
import { StoryMasthead } from '../../story-masthead';
import { GalleryPreview } from './gallery-preview';
import styles from './gallery.module.css';

const photosPerPage = 24;

type GalleryPhoto = PublishedGallery['photos'][number];

function pageNumber(value: string | string[] | undefined, last: number) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,5}$/.test(value)) return 1;
  return Math.max(1, Math.min(Number(value), last));
}

function photoLabel(photo: GalleryPhoto, position: number) {
  return photo.alt ? 'Ampliar: ' + photo.alt : 'Ampliar foto ' + position;
}

function GalleryMedia({ photos, offset, originalHref }: {
  photos: GalleryPhoto[]; offset: number; originalHref: string;
}) {
  if (!photos.length) return <div className={styles.empty}>
    <p>La galería no está disponible en este momento.</p>
    <a className={layout.textLink} href={originalHref}>Ver publicación original <ArrowUpRight size={16} aria-hidden="true" /></a>
  </div>;
  return <ul className={styles.photos}>
    {photos.map((photo, index) => (
      <li key={photo.href} data-editorial-reveal data-editorial-enter-children>
        <figure>
          <a href={photo.href} className={styles.photo} aria-label={photoLabel(photo, offset + index + 1)}>
            <GalleryPreview key={photo.preview} src={photo.preview || photo.href} original={photo.href} alt={photo.alt} />
          </a>
          {photo.caption && <figcaption>{photo.caption}</figcaption>}
        </figure>
      </li>
    ))}
  </ul>;
}

export const metadata = { title: 'Fotos de carrera | ACTV' };

type Story = (typeof raceArchive | typeof additionalRaceArticles)[number];
type GalleryArticle = ReturnType<typeof loadEditorial>;
type GalleryQuery = { galeria?: string | string[]; pagina?: string | string[] };

async function GalleryTitle({ article, title }: { article: GalleryArticle; title: string }) {
  return (await article)?.title || title;
}

async function GalleryBackLink({ article, story, query }: { article: GalleryArticle; story: Story; query: GalleryQuery }) {
  const galleries = (await article)?.galleries ?? [];
  const gallery = galleries[pageNumber(query.galeria, galleries.length) - 1];
  const backPath = storyHref(story.path) + (gallery?.id ? '#' + gallery.id : '');
  return <Link className={layout.textLink} href={backPath}><ArrowLeft size={16} aria-hidden="true" /> Volver a la crónica</Link>;
}

async function GalleryCount({ article, query }: { article: GalleryArticle; query: GalleryQuery }) {
  const galleries = (await article)?.galleries ?? [];
  const total = galleries[pageNumber(query.galeria, galleries.length) - 1]?.photos.length ?? 0;
  if (!total) return null;
  const offset = (pageNumber(query.pagina, Math.ceil(total / photosPerPage)) - 1) * photosPerPage;
  return <p className={styles.count}>Fotos {offset + 1}–{Math.min(offset + photosPerPage, total)} de {total}</p>;
}

async function RaceGalleryContent({ story, query, article: articlePromise }: { story: Story; query: GalleryQuery; article: GalleryArticle }) {
  const article = await articlePromise;
  const galleries = article?.galleries ?? [];
  const selected = pageNumber(query.galeria, galleries.length);
  const gallery = galleries[selected - 1];
  const total = gallery?.photos.length ?? 0;
  const pages = Math.ceil(total / photosPerPage);
  const page = pageNumber(query.pagina, pages);
  const offset = (page - 1) * photosPerPage;
  const photos = gallery?.photos.slice(offset, offset + photosPerPage) ?? [];
  const articlePath = storyHref(story.path);
  const backPath = articlePath + (gallery?.id ? '#' + gallery.id : '');
  const galleryPath = (index: number, page: number) => articlePath + '/fotos?galeria=' + index + '&pagina=' + page + '#fotos';
  const pagination = <nav className={styles.pagination} aria-label="Páginas de fotos">
      {page > 1 ? <Link className={layout.textLink} href={galleryPath(selected, page - 1)} prefetch>
        <ArrowLeft size={16} aria-hidden="true" /> Anterior
      </Link> : <span />}
      <p>Página {page} de {pages}</p>
      {page < pages && <Link className={layout.textLink} href={galleryPath(selected, page + 1)} prefetch>
        Siguiente <ArrowRight size={16} aria-hidden="true" />
      </Link>}
    </nav>;

  return (
    <>
        {(galleries.length > 1 || pages > 1) && <div className={styles.galleryNavBand}>
          {galleries.length > 1 && <nav className={layout.wrap + ' ' + styles.galleryNav} aria-label="Galerías de la crónica">
            {galleries.map((item, index) => (
              <Link key={item.id || index} className={layout.textLink} href={galleryPath(index + 1, 1)}
                aria-current={selected === index + 1 ? 'page' : undefined} prefetch={false}>
                Galería {index + 1}
              </Link>
            ))}
          </nav>}
          {pages > 1 && <div className={layout.wrap + ' ' + styles.galleryPageControls}>
            {pagination}
            {pages > 4 && <RouteSearchForm key={`${selected}:${page}`} action={articlePath + '/fotos#fotos'} prefetch={false} className={styles.pageJump} aria-label="Ir directamente a una página">
              <input type="hidden" name="galeria" value={selected} />
              <label>Página <input aria-label="Número de página" name="pagina" type="number" min={1} max={pages} defaultValue={page} required /></label>
              <button type="submit">Ir <ArrowRight size={15} aria-hidden="true" /></button>
            </RouteSearchForm>}
          </div>}
        </div>}
        <div className={layout.wrap + ' ' + styles.galleryContents}>
          {article?.archivedOn && <p className={layout.note}>Índice de fotos conservado del archivo original (18/12/2026).</p>}
          <GalleryMedia photos={photos} offset={offset} originalHref={gallery?.original || wordpressSite + story.path} />
          <div className={styles.galleryBottom}>
            {pages > 1 && pagination}
            <div className={styles.galleryActions}>
              <Link href={backPath} data-actv-command="primary">Volver a la crónica <ArrowRight size={16} aria-hidden="true" /></Link>
              <a className={layout.textLink} href={gallery?.original || wordpressSite + story.path}>Ver publicación original <ArrowUpRight size={16} aria-hidden="true" /></a>
            </div>
          </div>
        </div>
    </>
  );
}

export default async function RaceGalleryPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ galeria?: string | string[]; pagina?: string | string[] }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const story = [...raceArchive, ...additionalRaceArticles].find(item => storyRouteSlug(item.path) === slug);
  if (!story) notFound();
  const article = loadEditorial(story.path, 'posts', true);
  const articlePath = storyHref(story.path);

  return <PublicSite editorial compact task active="/cronicas">
    <StoryMasthead gallery title={<Suspense fallback={story.title}><GalleryTitle article={article} title={story.title} /></Suspense>} date={<time dateTime={story.date}>{raceDate(story.date)}</time>}>
      <Suspense fallback={<Link className={layout.textLink} href={articlePath}><ArrowLeft size={16} aria-hidden="true" /> Volver a la crónica</Link>}>
        <GalleryBackLink article={article} story={story} query={query} />
      </Suspense>
      <a className={layout.textLink} href={raceResults(story.path)}>{resultsLabel(raceResults(story.path))} <ArrowUpRight size={15} aria-hidden="true" /></a>
      <Link className={layout.textLink} href="/eventos#cronicas">Archivo de eventos</Link>
    </StoryMasthead>
    <section id="fotos" className={styles.gallery} aria-labelledby="gallery-title">
      <PassageHeading title="Fotos de la carrera" headingId="gallery-title">
        <Suspense fallback={null}><GalleryCount article={article} query={query} /></Suspense>
      </PassageHeading>
      <Suspense fallback={<div className={layout.wrap + ' ' + styles.galleryContents}><p role="status" className={layout.note}>Consultando galería…</p></div>}>
        <RaceGalleryContent story={story} query={query} article={article} />
      </Suspense>
    </section>
  </PublicSite>;
}
