import type { Metadata } from 'next';
import { ArrowLeft } from 'lucide-react';
import { PublicSite } from '@/shared/ui/public-site';
import Link from '@/shared/ui/RouteLink';
import { RaceHeading } from '@/features/registration/race-heading';
import { PassRecovery } from '@/features/runner-account/pass-recovery';
import layout from '@/shared/ui/public-site.module.css';
import Status from '../../../features/registration/status';

export const metadata: Metadata = {
  title: 'Estado de la inscripción | ACTV', referrer: 'no-referrer', robots: { index: false, follow: false },
};

export default async function OrderStatusPage({ searchParams }: {
  searchParams: Promise<{ orden?: string | string[]; cancelado?: string | string[] }>;
}) {
  const { orden, cancelado } = await searchParams;
  const orderId = typeof orden === 'string' ? orden : '';
  if (orden === undefined) return <PublicSite editorial compact task>
    <RaceHeading title="Recupera tu folio" compact>
      <Link href="/carreras" className={layout.textLink}><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
    </RaceHeading>
    <div className={layout.wrap}><PassRecovery /></div>
  </PublicSite>;
  return <Status key={orderId} orderId={orderId} canceled={cancelado === '1'} />;
}
