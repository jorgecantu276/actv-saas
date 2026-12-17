import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Award, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import { actvPhotography } from '../../_pagos/race-photography';
import { RacePhotoSequence } from '../../_pagos/race-photo-sequence';
import journey from '../../_pagos/race-journey.module.css';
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
      <section className="mx-auto max-w-3xl px-6 py-12 sm:py-20">
        <div className="actv-reveal space-y-5 rounded-xl border border-[var(--actv-surface-border)] bg-[var(--actv-surface)] p-4 sm:p-8">
          <RacePhoto fallback={actvPhotography.beachRun} className={journey.contextPhoto} sizes="(max-width: 760px) 88vw, 700px" />
          <div>
          <Award className="text-[var(--actv-focus)]" size={46} aria-hidden="true" />
          <p className="mt-8 text-sm font-semibold text-[var(--actv-focus)]">Asistencia confirmada</p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-6xl">Estuve en {achievement.event_name}</h1>
          <p className="mt-5 text-lg text-[var(--actv-neutral)]">{raceDate(achievement.event_date)}</p>
          <div className="mt-9 flex flex-wrap items-start gap-4">
            <a data-actv-command="primary" href={`/logros/${slug}/opengraph-image`} download="actv-logro.png">Guardar imagen</a>
            <ShareAchievement eventName={achievement.event_name} />
          </div>
          <nav aria-label="Seguir en ACTV" className="mt-6 flex flex-wrap gap-x-5">
            <Link href="/mi-actv#pasaporte" data-actv-nav-item="tabs" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4">
              Ir a mi pasaporte <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
            <Link href="/carreras" data-actv-nav-item="tabs" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4">
              Ver próximas carreras <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
          </nav>
          </div>
        </div>
        <RacePhotoSequence id="achievement-photo-moments" title="Recuerdos de la comunidad ACTV"
          order={['podium', 'community']} />
      </section>
    </PublicSite>
  );
}
