import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../../_pagos/public-site';
import { EditorialClose, PassageHeading, PassagePhoto } from '../../../_pagos/editorial-passage';
import layout from '../../../_pagos/public-site.module.css';
import { loadEditorial, type PublishedGallery } from '../../../inicio/load-editorial';
import { additionalRaceArticles, raceArchive, storyHref, storyRouteSlug, wordpressSite } from '../../../inicio/wordpress-content';
import { StoryMasthead } from '../../story-masthead';
import { storyPhoto } from '../../story-media';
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

async function archivedMediaAvailable(photos: GalleryPhoto[]) {
  if (!photos.length) return false;
  const samples = new Set([photos[0].href, photos.at(-1)!.href]);
  const checks = await Promise.all([...samples].map(async href => {
    try {
      const url = new URL(href);
      if (url.origin !== new URL(wordpressSite).origin || !url.pathname.startsWith('/wp-content/uploads/')) return false;
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(2500) });
      return response.status === 405 || response.status === 501 || (response.ok && Boolean(response.headers.get('content-type')?.startsWith('image/')));
    } catch {
      return false;
    }
  }));
  return checks.some(Boolean);
}

export const metadata = { title: 'Fotos de carrera | ACTV' };

export default async function RaceGalleryPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ galeria?: string | string[]; pagina?: string | string[] }>;
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const story = [...raceArchive, ...additionalRaceArticles].find(item => storyRouteSlug(item.path) === slug);
  if (!story) notFound();

  const article = await loadEditorial(story.path, 'posts', true);
  const galleries = article?.galleries ?? [];
  const selected = pageNumber(query.galeria, galleries.length);
  const gallery = galleries[selected - 1];
  const total = gallery?.photos.length ?? 0;
  const pages = Math.ceil(total / photosPerPage);
  const page = pageNumber(query.pagina, pages);
  const offset = (page - 1) * photosPerPage;
  const photos = gallery?.photos.slice(offset, offset + photosPerPage) ?? [];
  const showMedia = !article?.archivedOn || await archivedMediaAvailable(photos);
  const firstPhoto = showMedia ? photos[0] : undefined;
  const lastPhoto = showMedia && photos.length > 1 ? photos.at(-1) : undefined;
  const thumbnails = showMedia ? photos.slice(1, lastPhoto ? -1 : undefined) : [];
  const articlePath = storyHref(story.path);
  const backPath = articlePath + (gallery?.id ? '#' + gallery.id : '');
  const galleryPath = (index: number, page: number) => articlePath + '/fotos?galeria=' + index + '&pagina=' + page + '#fotos';
  const pagination = <nav className={styles.pagination} aria-label="Páginas de fotos">
      {page > 1 ? <Link className={layout.textLink} href={galleryPath(selected, page - 1)} prefetch={false}>
        <ArrowLeft size={16} aria-hidden="true" /> Anterior
      </Link> : <span />}
      <p>Página {page} de {pages}</p>
      {page < pages && <Link className={layout.textLink} href={galleryPath(selected, page + 1)} prefetch={false}>
        Siguiente <ArrowRight size={16} aria-hidden="true" />
      </Link>}
    </nav>;
  const closingPhoto = lastPhoto ? {
    src: lastPhoto.href, alt: lastPhoto.alt || 'Fotografía de ' + story.title,
    caption: lastPhoto.caption || story.title + ' · Archivo ACTV',
  } : storyPhoto(story.path);

  return (
    <PublicSite editorial compact active="/cronicas">
      <StoryMasthead gallery title={article?.title || story.title} date={<time dateTime={story.date}>{raceDate(story.date)}</time>}>
        <Link className={layout.textLink} href={backPath}><ArrowLeft size={16} aria-hidden="true" /> Volver a la crónica</Link>
        <Link className={layout.textLink} href={articlePath + '#resultados'}>Resultados <ArrowUpRight size={15} aria-hidden="true" /></Link>
        <Link className={layout.textLink} href="/eventos#cronicas">Archivo de eventos</Link>
      </StoryMasthead>
      <section id="fotos" className={styles.gallery} aria-labelledby="gallery-title">
        <PassageHeading title="Fotos de la carrera" headingId="gallery-title">
          {total > 0 && <p className={styles.count}>Fotos {offset + 1}–{offset + photos.length} de {total}</p>}
        </PassageHeading>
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
            {pages > 4 && <form action={articlePath + '/fotos#fotos'} method="get" className={styles.pageJump} aria-label="Ir directamente a una página">
              <input type="hidden" name="galeria" value={selected} />
              <label>Página <input aria-label="Número de página" name="pagina" type="number" min={1} max={pages} defaultValue={page} required /></label>
              <button type="submit">Ir <ArrowRight size={15} aria-hidden="true" /></button>
            </form>}
          </div>}
        </div>}
        {firstPhoto && <PassagePhoto>
          <a href={firstPhoto.href} aria-label={photoLabel(firstPhoto, offset + 1)}>
            <Image src={firstPhoto.href} alt={firstPhoto.alt} fill sizes="(max-width: 1450px) 92vw, 1340px" />
          </a>
        </PassagePhoto>}
        <div className={layout.wrap + ' ' + styles.galleryContents}>
          {firstPhoto?.caption && <p className={styles.featureCaption}>{firstPhoto.caption}</p>}
          {article?.archivedOn && <p className={layout.note}>Índice de fotos conservado del archivo original (18/12/2026).</p>}
          {thumbnails.length > 0 && (
            <ul className={styles.photos}>
              {thumbnails.map((photo, index) => (
                <li key={photo.href} data-editorial-reveal data-editorial-enter-children>
                  <figure>
                    <a href={photo.href} className={styles.photo} aria-label={photoLabel(photo, offset + index + 2)}>
                      <Image src={photo.href} width={400} height={300} sizes="(max-width: 560px) 45vw, (max-width: 900px) 30vw, (max-width: 1450px) 22vw, 320px" alt={photo.alt} />
                    </a>
                    {photo.caption && <figcaption>{photo.caption}</figcaption>}
                  </figure>
                </li>
              ))}
            </ul>
          )}
          {!showMedia && photos.length > 0 && <div className={styles.empty}><p>El índice de fotos se conserva. Las imágenes del archivo no están disponibles en este momento.</p><a className={layout.textLink} href={gallery?.original || wordpressSite + story.path}>Consultar la galería original <ArrowUpRight size={16} aria-hidden="true" /></a></div>}
          {!photos.length && <div className={styles.empty}><p>La galería no está disponible en este momento.</p><a className={layout.textLink} href={gallery?.original || wordpressSite + story.path}>Ver publicación original <ArrowUpRight size={16} aria-hidden="true" /></a></div>}
        </div>
      </section>
      <EditorialClose title={pages > 1 ? 'Páginas de fotos' : 'Volver a la crónica'} headingId="gallery-end-title" photo={closingPhoto}
        photoLink={lastPhoto ? { href: lastPhoto.href, label: photoLabel(lastPhoto, offset + photos.length) } : undefined}>
        {pages > 1 && pagination}
        <Link href={backPath} data-actv-command="primary">Volver a la crónica <ArrowRight size={16} aria-hidden="true" /></Link>
        <a className={layout.textLink} href={gallery?.original || wordpressSite + story.path}>Ver publicación original <ArrowUpRight size={16} aria-hidden="true" /></a>
      </EditorialClose>
    </PublicSite>
  );
}
