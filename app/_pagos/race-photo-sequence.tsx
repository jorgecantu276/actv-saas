import { ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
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
  return (
    <section className={styles.gallery} aria-labelledby={id}>
      <div className={styles.heading}>
        <h2 id={id}>{title}</h2>
        {archiveLink && <Link data-actv-nav-item="tabs" href="/inicio#race-photo-moments">
          Fotos y crónicas <ArrowUpRight size={16} aria-hidden="true" />
        </Link>}
      </div>
      <ul className={styles.photos}>
        {order.map(key => {
          const { title: moment, photo } = moments[key];
          return (
            <li key={key}>
              <RacePhoto fallback={photo} className={styles.image}
                sizes="(max-width: 560px) 90vw, (max-width: 900px) 46vw, 34vw" />
              <h3>{moment}</h3>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
