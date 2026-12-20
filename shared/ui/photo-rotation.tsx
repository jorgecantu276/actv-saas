'use client';

import { useEffect, useId, useState, type RefObject, type CSSProperties, type FocusEvent } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';
import { RacePhoto } from '../../features/race-discovery/race-art';
import type { EditorialPhoto } from '../../features/race-discovery/race-photography';
import styles from './photo-rotation.module.css';

export type RotationPhoto = EditorialPhoto & { position?: string; mobilePosition?: string };

export function usePhotoRotation(region: RefObject<HTMLElement | null>, labels: readonly string[], controlId?: string) {
  const generatedId = useId();
  const id = controlId ?? generatedId;
  const [selected, setSelected] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [mounted, setMounted] = useState<number[]>([0]);

  useEffect(() => {
    const section = region.current;
    if (!section) return;
    let intersecting = false;
    function update() {
      setVisible(intersecting && !document.hidden);
    }
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.intersectionRatio >= .15;
      update();
    }, { threshold: .15 });
    observer.observe(section);
    document.addEventListener('visibilitychange', update);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [region]);

  function select(index: number, manual: boolean) {
    const next = (index + labels.length) % labels.length;
    if (manual) {
      setPlaying(false);
      setAnnouncement(labels[next] + ', ' + (next + 1) + ' de ' + labels.length);
    }
    setSelected(next);
    // Preserve the prior layer for the crossfade. The initial render requests
    // only the hero; subsequent slides request adjacent photos on demand.
    warmAdjacent(next);
  }

  function warmAdjacent(index: number) {
    if (labels.length < 2) return;
    setMounted(previous => {
      const next = [index, (index + 1) % labels.length, (index + labels.length - 1) % labels.length];
      return next.every(value => previous.includes(value)) ? previous : [...new Set([...previous, ...next])];
    });
  }

  function onFocus(event: FocusEvent<HTMLElement>) {
    if (event.target.matches(':focus-visible')) setPlaying(false);
  }

  return {
    id, labels, selected, playing, announcement, onFocus, select, mounted, warmAdjacent,
    advancing: playing && visible,
    toggle: () => setPlaying(value => !value),
  };
}

export function PhotoRotationLayers({ photos, selected, mounted, warmAdjacent, sizes, className, decorative = false }: {
  photos: readonly RotationPhoto[];
  selected: number;
  mounted: readonly number[];
  warmAdjacent: (index: number) => void;
  sizes: string;
  className?: string;
  decorative?: boolean;
}) {
  return <div className={[styles.layers, className].filter(Boolean).join(' ')}>
    {photos.map((photo, index) => (
      <div key={photo.src} className={styles.layer} data-current={selected === index} aria-hidden={decorative || selected !== index}
        style={{ '--photo-position': photo.position, '--photo-mobile-position': photo.mobilePosition } as CSSProperties}>
        {(index === selected || mounted.includes(index)) && <RacePhoto fallback={photo} priority={index === 0} retainFrame decorative sizes={sizes} className={styles.photo}
          onPhotoReady={index === selected ? () => warmAdjacent(index) : undefined} />}
        {!decorative && <span className="sr-only">{photo.alt}</span>}
      </div>
    ))}
  </div>;
}

export function PhotoRotationControls({ rotation }: { rotation: ReturnType<typeof usePhotoRotation> }) {
  const { id, labels, selected, playing, advancing, announcement, select, toggle } = rotation;
  if (labels.length < 2) return null;
  return <div className={styles.controls} aria-label="Controles de fotos">
    <div className={styles.indicators}>
      {labels.map((label, index) => (
        <button key={index} type="button" aria-label={label} aria-pressed={index === selected}
          aria-controls={id} onClick={() => select(index, true)}>
          <span className={styles.indicator} aria-hidden="true">
            {index === selected && advancing && <span className={styles.timer} onAnimationEnd={() => select(selected + 1, false)} />}
          </span>
        </button>
      ))}
    </div>
    <button type="button" className={styles.playback} aria-controls={id} aria-label={playing ? 'Pausar fotos' : 'Reproducir fotos'} onClick={toggle}>
      {playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
    </button>
    <button type="button" aria-label="Foto anterior" aria-controls={id} onClick={() => select(selected - 1, true)}><ArrowLeft size={17} aria-hidden="true" /></button>
    <button type="button" aria-label="Foto siguiente" aria-controls={id} onClick={() => select(selected + 1, true)}><ArrowRight size={17} aria-hidden="true" /></button>
    <span className="sr-only" role="status">{announcement}</span>
  </div>;
}
