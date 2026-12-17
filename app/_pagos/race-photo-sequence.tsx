'use client';

import { ArrowLeft, ArrowRight, ArrowUpRight, Maximize2, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, useState, type KeyboardEvent } from 'react';
import { RacePhoto } from './race-art';
import { actvPhotography } from './race-photography';
import styles from './race-photo-sequence.module.css';

const moments = {
  preparation: { title: 'Antes de la carrera', photo: actvPhotography.expo },
  start: { title: 'La salida', photo: actvPhotography.roadRunners },
  course: { title: 'En la ruta', photo: actvPhotography.contas },
  podium: { title: 'En el podio', photo: actvPhotography.podium },
  community: { title: 'La comunidad', photo: actvPhotography.community },
} as const;

export function RacePhotoSequence({ id, title, order, archiveLink = true }: {
  id: string;
  title: string;
  order: readonly (keyof typeof moments)[];
  archiveLink?: boolean;
}) {
  const viewer = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(0);
  const [viewing, setViewing] = useState(false);
  const active = moments[order[selected]];

  function move(offset: number) {
    setSelected(index => (index + offset + order.length) % order.length);
  }

  function navigate(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }

  return (
    <section className={styles.gallery} aria-labelledby={id}>
      <div className={styles.heading}>
        <h2 id={id}>{title}</h2>
        {archiveLink && <Link data-actv-nav-item="tabs" href="/inicio#race-photo-moments">
          Fotos y crónicas <ArrowUpRight size={16} aria-hidden="true" />
        </Link>}
      </div>
      <ul className={styles.photos}>
        {order.map((key, index) => {
          const { title: moment, photo } = moments[key];
          return (
            <li key={key}>
              <div className={styles.preview}>
                <RacePhoto fallback={photo} className={styles.image}
                  sizes="(max-width: 560px) 90vw, (max-width: 900px) 46vw, 34vw" />
                <button type="button" className={styles.expand} aria-label={'Ampliar foto: ' + moment}
                  onClick={() => { setSelected(index); setViewing(true); viewer.current?.showModal(); }}>
                  <Maximize2 size={19} aria-hidden="true" />
                </button>
              </div>
              <h3>{moment}</h3>
            </li>
          );
        })}
      </ul>
      <dialog ref={viewer} className={styles.viewer} aria-labelledby={id + '-viewer-title'} onKeyDown={navigate}
        onClose={() => setViewing(false)}
        onClick={event => { if (event.target === event.currentTarget) viewer.current?.close(); }}>
        {active && <div className={styles.viewerBody}>
          <div className={styles.viewerHeader}>
            <h3 id={id + '-viewer-title'}>{active.title}</h3>
            <button type="button" aria-label="Cerrar foto" onClick={() => viewer.current?.close()}><X size={22} aria-hidden="true" /></button>
          </div>
          <div className={styles.viewerImage}>
            {viewing && <Image src={active.photo.src} alt={active.photo.alt} fill sizes="(max-width: 850px) 94vw, 830px" />}
          </div>
          <div className={styles.viewerFooter}>
            <button type="button" aria-label="Foto anterior" onClick={() => move(-1)}><ArrowLeft size={21} aria-hidden="true" /></button>
            <p aria-live="polite">{active.photo.caption} <span>{selected + 1} de {order.length}</span></p>
            <button type="button" aria-label="Foto siguiente" onClick={() => move(1)}><ArrowRight size={21} aria-hidden="true" /></button>
          </div>
        </div>}
      </dialog>
    </section>
  );
}
