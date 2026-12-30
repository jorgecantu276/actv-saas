import type { Metadata } from 'next';
import MaintenanceDashboard from '@/features/event-operations/MaintenanceDashboard';

export const metadata: Metadata = { title: 'Mantenimiento | ACTV', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function MaintenancePage() {
  return <MaintenanceDashboard />;
}
