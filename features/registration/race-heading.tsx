import type { ReactNode } from 'react';
import { PassagePhoto } from '../../shared/ui/editorial-passage';
import { RacePhoto } from '../race-discovery/race-art';
import { actvPhotography, type EditorialPhoto } from '../race-discovery/race-photography';
import layout from '../../shared/ui/public-site.module.css';
import styles from '../race-discovery/race-journey.module.css';

export function RaceHeading({ title, meta, compact = false, eyebrow, action, children }: {
  title: string; meta?: ReactNode; compact?: boolean; eyebrow?: string; action?: ReactNode; children: ReactNode;
}) {
  return <header className={styles.raceDetailHeading} data-checkout-heading={compact || undefined}>
    <div className={layout.wrap}>
      <nav className={styles.raceDetailNav} aria-label={compact ? 'Navegación de inscripción' : 'Información de la carrera'}>{children}</nav>
      <div className={styles.raceDetailTitle}>
        {eyebrow && <p className={styles.raceDetailEyebrow}>{eyebrow}</p>}
        <h1>{title}</h1>
        {meta && <p className={layout.meta}>{meta}</p>}
        {action && <div className={styles.raceHeadingAction}>{action}</div>}
      </div>
    </div>
  </header>;
}

export function RaceDetailPhoto({ src, alt, fallback = actvPhotography.startingLine }: {
  src?: string | null; alt?: string; fallback?: EditorialPhoto;
}) {
  return <PassagePhoto>
    <RacePhoto src={src} alt={alt} fallback={fallback} retainFrame preservePortrait className={styles.raceBridgePhoto}
      sizes="(max-width: 1450px) 92vw, 1340px" />
  </PassagePhoto>;
}
