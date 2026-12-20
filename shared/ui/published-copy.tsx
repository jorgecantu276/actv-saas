'use client';

import { useEffect, useRef } from 'react';
import styles from './published-copy.module.css';
import type { PublishedEditorial } from '../../features/race-discovery/load-editorial';

export function PublishedCopy({ article }: { article: PublishedEditorial }) {
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const images = [...(content.current?.querySelectorAll('img') ?? [])];
    function failed(image: HTMLImageElement) {
      if (image.dataset.imageUnavailable) return;
      image.dataset.imageUnavailable = 'true';
      const gallery = image.closest<HTMLElement>('.wp-gallery-preview');
      if (gallery) {
        const tile = image.closest('a') ?? image;
        tile.dataset.imageUnavailable = 'true';
        if ([...gallery.querySelectorAll('img')].every(item => item.dataset.imageUnavailable)) gallery.dataset.imageUnavailable = 'true';
      } else {
        const message = document.createElement('span');
        message.className = styles.unavailableImage;
        message.textContent = image.alt ? `${image.alt} · Imagen no disponible` : 'Imagen no disponible';
        image.after(message);
      }
    }
    const listeners = images.map(image => {
      const onError = () => failed(image);
      image.addEventListener('error', onError);
      if (image.complete && image.naturalWidth === 0 && image.getAttribute('src')) onError();
      return () => image.removeEventListener('error', onError);
    });
    return () => listeners.forEach(remove => remove());
  }, [article.body]);
  return <div ref={content} className={styles.copy} dangerouslySetInnerHTML={{ __html: article.body }} />;
}
