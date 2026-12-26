import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { operationsViewFromPath } from '@/features/payments/actv-payment-paths';
import { OperationsWorkspace } from '../../operaciones/workspace';
import PaymentsPage from '../../pagos/page';

export const metadata: Metadata = {
  title: 'Punto de Venta | ACTV', manifest: '/manifest.json', appleWebApp: { capable: true, title: 'ACTV PDV', statusBarStyle: 'default' }, robots: { index: false, follow: false }, referrer: 'no-referrer',
};

type Search = { evento?: string; orden?: string; continuar?: string; vista?: string; volver?: string; pagoVista?: string };

export default async function PdvPage({ params, searchParams }: {
  params: Promise<{ station?: string[] }>;
  searchParams: Promise<Search>;
}) {
  const { station = [] } = await params;
  if (station.length > 1) notFound();
  if (station[0] === 'finanzas') return <PaymentsPage searchParams={searchParams} />;
  const view = operationsViewFromPath('/pdv' + (station.length ? '/' + station[0] : ''));
  if (!view) notFound();
  return <OperationsWorkspace searchParams={searchParams} station={view} />;
}
