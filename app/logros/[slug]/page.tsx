import Image from 'next/image';
import Link from '@/shared/ui/RouteLink';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../../shared/ui/public-site';
import layout from '../../../shared/ui/public-site.module.css';
import styles from '../../../features/runner-account/achievement.module.css';
import { getAchievement } from '../../../features/runner-account/achievement-data';
import { DownloadAchievement, ShareAchievement } from '../../../features/runner-account/share-achievement';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const achievement = await getAchievement((await params).slug).catch(() => null);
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
  let achievement;
  try {
    achievement = await getAchievement(slug);
  } catch {
    return <PublicSite editorial compact task>
      <section className={layout.wrap + ' ' + layout.page} aria-labelledby="logro-consulta">
        <h1 id="logro-consulta" className={layout.title}>No pudimos consultar el logro</h1>
        <p className={layout.note}>Intenta de nuevo para comprobar si el enlace sigue disponible.</p>
        <div className={layout.actions}>
          <a href={'/logros/' + encodeURIComponent(slug)} data-actv-command="primary">Volver a intentar</a>
          <Link href="/mi-actv#pasaporte" className={layout.textLink}>Ir a Mi ACTV <ArrowUpRight size={16} aria-hidden="true" /></Link>
        </div>
      </section>
    </PublicSite>;
  }
  if (!achievement) notFound();
  return (
    <PublicSite editorial compact task>
      <div className={layout.wrap + ' ' + layout.page}>
        <article className={styles.achievement} aria-labelledby="achievement-title">
          <header className={styles.poster}>
            <div className={styles.posterHeader}>
              <Image src="/icon-public.png" width={56} height={56} alt="ACTV" />
              <p>Asistencia confirmada</p>
            </div>
            <h1 id="achievement-title" className={styles.title}>
              <span>Estuve en</span>{' '}{achievement.event_name}
            </h1>
            <p className={styles.date}><time dateTime={achievement.event_date}>{raceDate(achievement.event_date)}</time></p>
            <p className={styles.posterFooter}>Mi pasaporte de carreras</p>
          </header>
          <div className={styles.commands}>
            <DownloadAchievement slug={slug} />
            <ShareAchievement eventName={achievement.event_name} />
          </div>
          <nav aria-label="Seguir en ACTV" className={layout.closing + ' ' + styles.followUp}>
            <Link href="/mi-actv#pasaporte" className={layout.textLink}>
              Ir a mi pasaporte <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
            <Link href="/carreras" className={layout.textLink}>Ver próximas carreras <ArrowUpRight size={16} aria-hidden="true" /></Link>
          </nav>
        </article>
      </div>
    </PublicSite>
  );
}
