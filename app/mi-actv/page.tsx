import type { Metadata } from 'next';
import RunnerSpace from '../../features/runner-account/runner-space';

export const metadata: Metadata = {
  title: 'Mi ACTV | Tu pasaporte de carreras',
  description: 'Tus próximas carreras, tu colección de asistencias y tus logros en la comunidad ACTV.',
  robots: { index: false, follow: false },
};

export default async function MiActvPage({ searchParams }: { searchParams: Promise<{ pedidos?: string | string[] }> }) {
  const { pedidos } = await searchParams;
  return <RunnerSpace liveMode={process.env.ACTV_PUBLIC_RACE_MODE === 'live'} recoverOrders={pedidos === '1'} />;
}
