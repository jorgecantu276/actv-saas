import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowRight, ArrowUpRight, CheckCircle2, UserRound } from 'lucide-react';
import Link from '@/components/RouteLink';
import { PublicSite, raceDate } from '@/app/_pagos/public-site';
import { DownloadSocialCard, ShareAchievement } from '@/app/logros/[slug]/share-achievement';
import { getRunnerProfile } from './profile-data';
import styles from './profile.module.css';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const profile = await getRunnerProfile((await params).slug).catch(() => null);
  const title = profile ? profile.display_name + ' · Mi ACTV' : 'Perfil de corredor | ACTV';
  const description = profile?.bio || 'Conoce su historia en la comunidad corredora ACTV.';
  const configured = URL.parse(process.env.ACTV_APP_URL ?? '');
  const metadataBase = configured && (configured.protocol === 'https:' || configured.hostname === '127.0.0.1')
    && !configured.username && !configured.password ? new URL(configured.origin) : undefined;
  return { ...(metadataBase && { metadataBase }), title, description, robots: { index: false, follow: false },
    openGraph: { title, description, type: 'profile', siteName: 'ACTV' },
    twitter: { card: 'summary_large_image', title, description } };
}

export default async function PublicRunner({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let profile;
  try { profile = await getRunnerProfile(slug); }
  catch { return <PublicSite editorial compact task><section className={styles.unavailable}><h1>Perfil temporalmente no disponible</h1><a href={'/corredores/' + encodeURIComponent(slug)}>Volver a intentar</a></section></PublicSite>; }
  if (!profile) notFound();
  return <PublicSite editorial compact>
    <article className={styles.profile}>
      <header className={styles.cover}>
        <div className={styles.identity}>
          <div className={styles.avatar}>
            {profile.photo_jpeg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={'data:image/jpeg;base64,' + profile.photo_jpeg} alt="" />
            ) : <UserRound size={64} aria-hidden="true" />}
          </div>
          <div className={styles.identityText}>
            <p className={styles.eyebrow}>Comunidad ACTV</p>
            <h1>{profile.display_name}</h1>
            {profile.bio && <p className={styles.bio}>{profile.bio}</p>}
          </div>
        </div>
        <ShareAchievement eventName="" title={'Perfil de ' + profile.display_name + ' · Mi ACTV'} label="Compartir perfil" />
      </header>
      <details className={styles.socialCard}><summary>Crear imagen para redes</summary><DownloadSocialCard slug={slug} profile /></details>
      <section className={styles.activity} aria-labelledby="profile-activity">
        <div className={styles.activityIntro}><h2 id="profile-activity">Historias de carrera</h2><span>{profile.achievements.length} {profile.achievements.length === 1 ? 'logro compartido' : 'logros compartidos'}</span></div>
        {profile.achievements.length ? <ol className={styles.timeline}>
          {profile.achievements.map(race => <li key={race.slug}>
            <span className={styles.check}><CheckCircle2 size={24} aria-hidden="true" /></span>
            <div><time dateTime={race.event_date}>{raceDate(race.event_date)}</time><h3>{race.event_name}</h3><p>Asistencia confirmada</p></div>
            <Link href={'/logros/' + race.slug}>Ver logro <ArrowUpRight size={17} aria-hidden="true" /></Link>
          </li>)}
        </ol> : <p className={styles.empty}>Aún no hay logros visibles en este perfil.</p>}
      </section>
      <section className={styles.invitation}>
        <div><h2>Tu propia historia empieza aquí.</h2><p>Reúne tus asistencias y comparte tus próximas metas con la comunidad.</p></div>
        <Link href="/mi-actv" data-actv-command="primary">Crear mi perfil ACTV <ArrowRight size={19} aria-hidden="true" /></Link>
      </section>
    </article>
  </PublicSite>;
}
