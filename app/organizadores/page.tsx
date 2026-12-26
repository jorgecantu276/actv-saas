import type { Metadata } from 'next';
import Organizers from '../../features/organizer-portal/organizers';

export const metadata: Metadata = {
  title: 'Organizadores | ACTV', referrer: 'no-referrer', robots: { index: false, follow: false },
};

export default async function OrganizersPage({ searchParams }: {
  searchParams: Promise<{ evento?: string | string[]; inscripcion?: string | string[]; reanudar?: string | string[]; mercadopago?: string | string[]; auth_error?: string | string[]; error_code?: string | string[]; seccion?: string | string[] }>;
}) {
  const { evento, inscripcion, reanudar, mercadopago, auth_error, error_code, seccion } = await searchParams;
  const eventId = typeof evento === 'string' ? evento : '';
  const mercadoPagoReturn = mercadopago === 'conectado' || mercadopago === 'error' ? mercadopago : undefined;
  const initialSection = typeof seccion === 'string' ? seccion : undefined;
  return <Organizers key={[eventId, mercadoPagoReturn, reanudar === '1', inscripcion === '1', initialSection].join(':')} initialEventId={eventId} shouldResume={reanudar === '1'} initialPublication={inscripcion === '1'} initialSection={initialSection}
    mercadoPagoReturn={mercadoPagoReturn} linkFailed={auth_error === '1' || typeof error_code === 'string'} />;
}
