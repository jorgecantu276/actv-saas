import type { Metadata } from 'next';
import EventOperations from '@/components/EventOperations';
import { operationsPath, paymentLoginPath, paymentPath, paymentRouteId, paymentScope } from '@/lib/actv-payment-paths';

export const metadata: Metadata = { title: 'Operaciones | ACTV', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function OperationsPage({ searchParams }: {
  searchParams: Promise<{ evento?: string | string[]; orden?: string | string[]; continuar?: string | string[]; vista?: string | string[]; volver?: string | string[] }>;
}) {
  const params = await searchParams;
  const scope = paymentScope(params.orden, params.evento);
  const returnToReports = params.volver === 'reportes';
  const paymentReturn = params.continuar === 'pagos' ? paymentPath(scope, returnToReports) : null;
  const eventId = paymentRouteId(params.evento);
  const initialReports = Boolean(eventId) && params.vista === 'reportes';
  const loginPath = paymentReturn ? paymentLoginPath(scope, returnToReports) : operationsPath(eventId, initialReports);
  return <EventOperations initialEventId={eventId} initialReports={initialReports} paymentReturn={paymentReturn} loginPath={loginPath} />;
}
