import type { Metadata } from 'next';
import RunnerSpace from '../../features/runner-account/runner-space';

export const metadata: Metadata = {
  title: 'Mi ACTV | Tu pase de carrera',
  description: 'Consulta tu pase de carrera, tus pedidos y las invitaciones para recuperar un folio.',
  robots: { index: false, follow: false },
};

export default async function MiActvPage({ searchParams }: { searchParams: Promise<{ pedidos?: string | string[]; asistencia?: string | string[]; invitaciones?: string | string[] }> }) {
  const { pedidos, asistencia, invitaciones } = await searchParams;
  return <RunnerSpace liveMode={process.env.ACTV_PUBLIC_RACE_MODE === 'live'} recoverOrders={pedidos === '1'} supportRecovery={asistencia === '1'} recoverInvitations={invitaciones === '1'} />;
}
