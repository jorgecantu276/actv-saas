'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { EditorialPhoto } from './race-photography';
import styles from './race-journey.module.css';

const localPhoto = /^(?:\/historico\/[a-z\d-]+\.jpg|\/actv-corredores-matamoros\.jpg)$/;

function usableSource(src: string | null | undefined) {
  if (!src) return false;
  if (localPhoto.test(src)) return true;
  const url = URL.parse(src);
  return url?.protocol === 'https:' && !url.username && !url.password;
}

export function RacePhoto({ src, alt = '', caption, fallback, priority = false, retainFrame = false, decorative = false, preservePortrait = false, editorialMotion = false, className, sizes, onPhotoReady }: {
  src?: string | null;
  alt?: string;
  caption?: string;
  fallback?: EditorialPhoto;
  priority?: boolean;
  retainFrame?: boolean;
  decorative?: boolean;
  preservePortrait?: boolean;
  editorialMotion?: boolean;
  className?: string;
  sizes: string;
  onPhotoReady?: () => void;
}) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [portraitSources, setPortraitSources] = useState<string[]>([]);
  const photo = src && usableSource(src) && !failedSources.includes(src)
    ? { src, alt, caption }
    : fallback && !failedSources.includes(fallback.src) ? fallback : null;
  const frame = `${styles.photo} ${className ?? ''}`;
  if (!photo) return retainFrame ? <div aria-hidden="true" className={frame} /> : null;
  const portrait = preservePortrait && portraitSources.includes(photo.src);

  return (
    <figure className={frame} data-portrait={portrait || undefined} data-editorial-reveal={editorialMotion || undefined} data-editorial-exit={editorialMotion || undefined}>
      <Image src={photo.src} alt={decorative ? '' : photo.alt} fill sizes={sizes} preload={priority} unoptimized={!localPhoto.test(photo.src)}
        referrerPolicy="no-referrer" onError={() => setFailedSources(previous => [...previous, photo.src])}
        onLoad={preservePortrait || onPhotoReady ? event => {
          if (preservePortrait && event.currentTarget.naturalWidth < event.currentTarget.naturalHeight * 1.2) {
            setPortraitSources(previous => previous.includes(photo.src) ? previous : [...previous, photo.src]);
          }
          onPhotoReady?.();
        } : undefined} />
      {!decorative && photo.caption && <figcaption>{photo.caption}</figcaption>}
      {portrait && photo.src === src && <a className={styles.originalPhoto} href={photo.src}>Ver imagen original</a>}
    </figure>
  );
}

