import type { Metadata } from 'next';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'ACTV | Carreras en Matamoros',
  description: 'Descubre carreras en Matamoros, compra tu folio y guarda tus asistencias en Mi ACTV.',
};
export { default } from '@/features/race-discovery/home-page';
