import { ArrowUpRight, Camera, Search, Timer } from 'lucide-react';
import { resultsLabel, timingIndex } from '@/features/race-discovery/race-results';
import Link from '@/shared/ui/RouteLink';
import styles from './events.module.css';

type RaceActionsProps = {
  title: string;
  resultsHref?: string;
  galleryHref?: string;
};

export function RaceActions({ title, resultsHref, galleryHref }: RaceActionsProps) {
  const needsSearch = resultsHref === timingIndex;
  const TimeIcon = needsSearch ? Search : Timer;
  return <div className={styles.raceActions}>
    {resultsHref && <a className={styles.timingAction} href={resultsHref}
      aria-label={resultsLabel(resultsHref) + ': ' + title} data-index={needsSearch || undefined}>
      <TimeIcon size={17} aria-hidden="true" />
      {resultsLabel(resultsHref)}
      <ArrowUpRight size={15} aria-hidden="true" />
    </a>}
    {galleryHref && <Link className={styles.photoAction} href={galleryHref} aria-label={'Ver fotos: ' + title}>
      <Camera size={17} aria-hidden="true" /> Fotos
    </Link>}
  </div>;
}
