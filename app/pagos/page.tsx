import type { Metadata } from 'next';
import AdminPayments from '@/features/payments/AdminPayments';

export const metadata: Metadata = { title: 'Pagos | ACTV' };

export default function PaymentsPage() {
  return <AdminPayments />;
}
