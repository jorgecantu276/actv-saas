import type { Metadata } from 'next';
import AdminPayments from '@/features/payments/AdminPayments';
import { paymentScope } from '@/features/payments/actv-payment-paths';

export const metadata: Metadata = { title: 'Pagos | ACTV', manifest: '/manifest.json', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ orden?: string | string[]; evento?: string | string[]; volver?: string | string[] }> }) {
  const { orden, evento, volver } = await searchParams;
  const scope = paymentScope(orden, evento);
  return <AdminPayments key={scope ? ('orderId' in scope ? scope.orderId : scope.eventId) : ''} initialQuery={scope} returnToReports={volver === 'reportes'} />;
}
