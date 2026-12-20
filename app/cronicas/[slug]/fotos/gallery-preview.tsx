'use client';

import Image from 'next/image';
import { ImageOff } from 'lucide-react';
import { useState } from 'react';
import styles from './gallery.module.css';

export function GalleryPreview({ src, original, alt }: { src: string; original: string; alt: string }) {
  const [previewFailed, setPreviewFailed] = useState(false);
  const [originalFailed, setOriginalFailed] = useState(false);
  const image = previewFailed ? original : src;
  if (originalFailed) return <span className={styles.photoUnavailable}><ImageOff size={24} aria-hidden="true" /> Foto no disponible<br />Abrir original</span>;
  return <Image src={image} width={400} height={300} sizes="(max-width: 560px) 45vw, (max-width: 900px) 30vw, (max-width: 1450px) 22vw, 320px"
    alt={alt} onError={() => {
      if (image === original) setOriginalFailed(true);
      else setPreviewFailed(true);
    }} />;
}
