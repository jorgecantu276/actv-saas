import type { Metadata } from 'next';
import EventOperations from '@/components/EventOperations';
import { operationsStationPath, operationsView, paymentLoginPath, paymentPath, paymentRouteId, paymentScope } from '@/lib/actv-payment-paths';

export const metadata: Metadata = { title: 'Operaciones | ACTV', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function OperationsPage({ searchParams }: {
  searchParams: Promise<{ evento?: string | string[]; orden?: string | string[]; continuar?: string | string[]; vista?: string | string[]; volver?: string | string[] }>;
}) {
  const params = await searchParams;
  const scope = paymentScope(params.orden, params.evento);
  const returnToReports = params.volver === 'reportes';
  const paymentReturn = params.continuar === 'pagos' ? paymentPath(scope, returnToReports) : null;
  const eventId = paymentRouteId(params.evento);
  const initialView = eventId ? operationsView(params.vista) : 'roster';
  const loginPath = paymentReturn ? paymentLoginPath(scope, returnToReports) : eventId ? operationsStationPath(eventId, initialView) : '/operaciones';
  return <EventOperations initialEventId={eventId} initialView={initialView} paymentReturn={paymentReturn} loginPath={loginPath} />;
}
