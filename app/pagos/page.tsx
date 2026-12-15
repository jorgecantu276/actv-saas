import type { Metadata } from 'next';
import AdminPayments from '@/features/payments/AdminPayments';

export const metadata: Metadata = { title: 'Pagos | ACTV' };

function id(value: string | string[] | undefined) {
  return typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value) ? value : undefined;
}

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ orden?: string | string[]; evento?: string | string[] }> }) {
  const { orden, evento } = await searchParams;
  const orderId = id(orden);
  const eventId = id(evento);
  const initialQuery = orderId ? { orderId } : eventId ? { eventId } : undefined;
  return <AdminPayments key={orderId ?? eventId ?? ''} initialQuery={initialQuery} />;
}
