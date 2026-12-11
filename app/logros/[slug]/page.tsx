import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Award, ArrowUpRight } from 'lucide-react';
import { PublicSite, publicButton, raceDate } from '../../_pagos/public-site';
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
        <div className="actv-reveal border border-[#d6d2c8] bg-[#202d29] px-7 py-12 text-white sm:px-14">
          <Award className="text-[#ff8c6c]" size={46} aria-hidden="true" />
          <p className="mt-8 text-sm font-semibold text-[#ff8c6c]">Asistencia confirmada</p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-6xl">Estuve en {achievement.event_name}</h1>
          <p className="mt-5 text-lg text-white/85">{raceDate(achievement.event_date)}</p>
          <div className="mt-9 flex flex-wrap items-start gap-4">
            <a href={`/logros/${slug}/opengraph-image`} download="actv-logro.png" className={publicButton}>Guardar imagen</a>
            <ShareAchievement eventName={achievement.event_name} />
          </div>
          <Link href="/carreras" className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline underline-offset-4">
            Ver próximas carreras <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </PublicSite>
  );
}
