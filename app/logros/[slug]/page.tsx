import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Award, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import { actvPhotography } from '../../_pagos/race-photography';
import { RacePhotoSequence } from '../../_pagos/race-photo-sequence';
import styles from '../achievement.module.css';
import { getAchievement } from './achievement-data';
import { ShareAchievement } from './share-achievement';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const achievement = await getAchievement((await params).slug);
  if (!achievement) return { title: 'Logro | ACTV', robots: { index: false, follow: false } };
  const title = 'Estuve en ' + achievement.event_name + ' | ACTV';
  const description = 'Asistencia registrada el ' + raceDate(achievement.event_date) + '.';
  const configured = URL.parse(process.env.ACTV_APP_URL ?? '');
  const metadataBase = configured?.protocol === 'https:' && !configured.username && !configured.password
    ? new URL(configured.origin) : undefined;
  return {
    ...(metadataBase && { metadataBase }),
    title, description, robots: { index: false, follow: false },
    openGraph: { title, description, type: 'website' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function AchievementPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const achievement = await getAchievement(slug);
  if (!achievement) notFound();
  return (
    <PublicSite>
      <div className={styles.page}>
        <article className={styles.poster + ' actv-reveal'}>
          <RacePhoto fallback={actvPhotography.beachRun} className={styles.photo} sizes="(max-width: 700px) 94vw, 610px" />
          <div className={styles.copy}>
          <Award size={39} aria-hidden="true" />
          <p className={styles.status}>Asistencia confirmada</p>
          <h1>Estuve en {achievement.event_name}</h1>
          <p><time dateTime={achievement.event_date}>{raceDate(achievement.event_date)}</time></p>
          <div className={styles.commands}>
            <a data-actv-command="primary" href={`/logros/${slug}/opengraph-image`} download="actv-logro.png">Guardar imagen</a>
            <ShareAchievement eventName={achievement.event_name} />
          </div>
          <nav aria-label="Seguir en ACTV" className={styles.links}>
            <Link href="/mi-actv#pasaporte" data-actv-nav-item="tabs">
              Ir a mi pasaporte <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
            <Link href="/carreras" data-actv-nav-item="tabs">
              Ver próximas carreras <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </nav>
          </div>
        </article>
        <RacePhotoSequence id="achievement-photo-moments" title="Recuerdos de la comunidad ACTV"
          order={['podium', 'community']} />
      </div>
    </PublicSite>
  );
}
