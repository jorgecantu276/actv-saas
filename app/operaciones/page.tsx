import type { Metadata } from 'next';
import EventOperations from '@/components/EventOperations';
import { paymentLoginPath, paymentPath, paymentRouteId, paymentScope } from '@/lib/actv-payment-paths';

export const metadata: Metadata = { title: 'Operaciones | ACTV', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default async function OperationsPage({ searchParams }: {
  searchParams: Promise<{ evento?: string | string[]; orden?: string | string[]; continuar?: string | string[] }>;
}) {
  const params = await searchParams;
  const scope = paymentScope(params.orden, params.evento);
  const paymentReturn = params.continuar === 'pagos' ? paymentPath(scope) : null;
  const eventId = paymentRouteId(params.evento);
  const loginPath = paymentReturn ? paymentLoginPath(scope) : eventId ? '/operaciones?evento=' + eventId : '/operaciones';
  return <EventOperations initialEventId={eventId} paymentReturn={paymentReturn} loginPath={loginPath} />;
}
