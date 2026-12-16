import type { Metadata } from 'next';
import RunnerSpace from './runner-space';
import { loadPublicRaces } from '../_pagos/public-races';

export const metadata: Metadata = {
  title: 'Mi ACTV | Tu pasaporte de carreras',
  description: 'Tus próximas carreras, tu colección de asistencias y tus logros en la comunidad ACTV.',
  robots: { index: false, follow: false },
};

export default async function MiActvPage({ searchParams }: { searchParams: Promise<{ pedidos?: string | string[] }> }) {
  const [{ pedidos }, { races }] = await Promise.all([searchParams, loadPublicRaces()]);
  const publishedRaces = races.map(race => ({ eventId: race.event_id, slug: race.slug, imageUrl: race.image_url }));
  return <RunnerSpace liveMode={process.env.ACTV_PUBLIC_RACE_MODE === 'live'} recoverOrders={pedidos === '1'} publishedRaces={publishedRaces} />;
}
