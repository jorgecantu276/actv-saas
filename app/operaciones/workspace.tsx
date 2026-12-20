import EventOperations from '@/features/event-operations/EventOperations';
import { operationsStationPath, operationsView, paymentLoginPath, paymentPath, paymentRouteId, paymentScope } from '@/features/payments/actv-payment-paths';

export async function OperationsWorkspace({ searchParams, station }: {
  station?: import('@/features/payments/actv-payment-paths').OperationsWorkspaceView;
  searchParams: Promise<{ evento?: string | string[]; orden?: string | string[]; continuar?: string | string[]; vista?: string | string[]; volver?: string | string[] }>;
}) {
  const params = await searchParams;
  const scope = paymentScope(params.orden, params.evento);
  const returnToReports = params.volver === 'reportes';
  const paymentReturn = params.continuar === 'pagos' ? paymentPath(scope, returnToReports) : null;
  const eventId = paymentRouteId(params.evento);
  const initialView = station ?? operationsView(params.vista);
  const loginPath = paymentReturn ? paymentLoginPath(scope, returnToReports) : operationsStationPath(eventId, initialView);
  return <EventOperations initialEventId={eventId} initialView={initialView} paymentReturn={paymentReturn} loginPath={loginPath} />;
}
