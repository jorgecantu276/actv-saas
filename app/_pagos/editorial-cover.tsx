'use client';

import { useRef, type ReactNode } from 'react';
import { PhotoRotationControls, PhotoRotationLayers, usePhotoRotation, type RotationPhoto } from './photo-rotation';
import layout from './public-site.module.css';
import styles from './editorial-cover.module.css';

export function EditorialCover({ title, eyebrow, photos, children }: {
  title: ReactNode;
  eyebrow?: ReactNode;
  photos: readonly RotationPhoto[];
  children?: ReactNode;
}) {
  const region = useRef<HTMLElement>(null);
  const rotation = usePhotoRotation(region, photos.map(photo => photo.caption));
  const titleId = rotation.id + '-title';
  const rotating = photos.length > 1;

  return (
    <header ref={region} className={styles.cover} data-editorial-exit aria-labelledby={titleId}
      aria-roledescription={rotating ? 'carrusel' : undefined} onFocus={rotation.onFocus}>
      <div id={rotation.id} className={styles.coverPhoto}>
        <PhotoRotationLayers photos={photos} selected={rotation.selected} mounted={rotation.mounted} warmAdjacent={rotation.warmAdjacent} sizes="(max-width: 700px) 100vw, 75vw" />
      </div>
      <div className={layout.wrap + ' ' + styles.coverCopy}>
        {eyebrow && <p className={layout.eyebrow}>{eyebrow}</p>}
        <h1 id={titleId}>{title}</h1>
        {children && <div className={styles.actions}>{children}</div>}
        {rotating && <div className={styles.rotation}>
          <PhotoRotationControls rotation={rotation} />
          <p className={styles.photoCaption}>{photos[rotation.selected].caption}</p>
        </div>}
      </div>
    </header>
  );
}
