'use client';

import { ImageOff } from 'lucide-react';
import { useState } from 'react';
import styles from './published-copy.module.css';

export function PublishedPhoto({ src, srcSet, sizes, alt, width, height }: {
  src: string; srcSet?: string; sizes: string; alt: string; width: number; height: number;
}) {
  const [failed, setFailed] = useState('');
  if (failed === src) return <span className={styles.photoFallback}><ImageOff size={24} aria-hidden="true" /> Foto no disponible</span>;
  // WordPress supplies the real archived image and its responsive source set.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} srcSet={srcSet} sizes={sizes} alt={alt} width={width} height={height} loading="lazy" onError={() => setFailed(src)} />;
}
