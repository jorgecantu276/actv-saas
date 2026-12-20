import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PublicSite } from '@/shared/ui/public-site';
import { getRunnerProfile } from '@/features/runner-account/profile-data';
import styles from '@/features/runner-account/profile.module.css';
import { RunnerPortfolio } from '@/features/runner-account/runner-portfolio';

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
  return <PublicSite editorial compact><RunnerPortfolio key={slug} profile={profile} slug={slug} /></PublicSite>;
}
