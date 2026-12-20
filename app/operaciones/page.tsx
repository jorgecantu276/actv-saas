import type { Metadata } from 'next';
import { OperationsWorkspace } from './workspace';

export const metadata: Metadata = { title: 'Operaciones | ACTV', manifest: '/manifest.json', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function OperationsPage({ searchParams }: { searchParams: Parameters<typeof OperationsWorkspace>[0]['searchParams'] }) {
  return <OperationsWorkspace searchParams={searchParams} />;
}
