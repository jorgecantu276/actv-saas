'use client';

import Image from 'next/image';
import { ImageOff } from 'lucide-react';
import { useState } from 'react';
import styles from './gallery.module.css';

export function GalleryPreview({ src, alt }: { src: string; alt: string }) {
  const [failedSource, setFailedSource] = useState('');
  if (failedSource === src) return <span className={styles.photoUnavailable}><ImageOff size={24} aria-hidden="true" /> Foto no disponible<br />Abrir original</span>;
  return <Image src={src} width={400} height={300} sizes="(max-width: 560px) 45vw, (max-width: 900px) 30vw, (max-width: 1450px) 22vw, 320px" alt={alt} onError={() => setFailedSource(src)} />;
}
