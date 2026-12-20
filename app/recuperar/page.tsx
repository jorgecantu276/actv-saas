import type { Metadata } from 'next';
import { accountReturnPath } from '@/shared/auth/auth-recovery-path';
import RecoveryForm from './recovery-form';

export const metadata: Metadata = {
  title: 'Recuperar contraseña | ACTV',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
};

export default async function RecoveryPage({ searchParams }: {
  searchParams: Promise<{ volver?: string | string[] }>;
}) {
  const { volver } = await searchParams;
  return <RecoveryForm returnPath={accountReturnPath(typeof volver === 'string' ? volver : undefined)} />;
}
