'use client';

import Image from 'next/image';
import { useState } from 'react';
import styles from './race-journey.module.css';

export function RacePhoto({ src, alt = '', caption, priority = false, retainFrame = false, className, sizes }: {
  src: string | null | undefined;
  alt?: string;
  caption?: string;
  priority?: boolean;
  retainFrame?: boolean;
  className?: string;
  sizes: string;
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  if (!src) return null;

  const local = /^\/historico\/[a-z\d-]+\.jpg$/.test(src);
  if (!local) {
    try {
      const url = new URL(src);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
    } catch {
      return null;
    }
  }

  if (failedSource === src) return retainFrame ? <div aria-hidden="true" className={`${styles.photo} ${className ?? ''}`} /> : null;

  return (
    <figure className={`${styles.photo} ${className ?? ''}`}>
      <Image src={src} alt={alt} fill sizes={sizes} preload={priority} unoptimized={!local}
        referrerPolicy="no-referrer" onError={() => setFailedSource(src)} />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

