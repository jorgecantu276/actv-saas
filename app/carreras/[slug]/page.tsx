import Link from 'next/link';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { PublicSite } from '../../_pagos/public-site';
import { legacyRacePages, wordpressSite } from '../../inicio/wordpress-content';
import { RacePhoto } from '../../_pagos/race-art';
import { actvPhotography } from '../../_pagos/race-photography';
import { RacePhotoSequence } from '../../_pagos/race-photo-sequence';
import journey from '../../_pagos/race-journey.module.css';
import Checkout from './checkout';

export const metadata: Metadata = { title: 'Inscripciones en línea | ACTV', referrer: 'no-referrer' };

async function checkoutAvailability(slug: string) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const endpoint = URL.parse('/functions/v1/actv-checkout', process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (!key || !endpoint) return 'unavailable';

  try {
    const result = await fetch(endpoint, {
      method: 'POST',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'event', slug }),
      cache: 'no-store',
      signal: AbortSignal.timeout(7_000),
    });
    if (result.status === 200) return 'open';
    if (result.status === 404 && (await result.json())?.error === 'event_not_found') return 'missing';
  } catch {
    return 'unavailable';
  }
  return 'unavailable';
}

export default async function RaceCheckoutPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ pago?: string }>;
}) {
  const { slug } = await params;
  const legacyRace = legacyRacePages.find((race) => race.slug === slug);
  if (!legacyRace || (await searchParams).pago === 'retomar') return <Checkout key={slug} slug={slug} />;

  const availability = await checkoutAvailability(slug);
  if (availability === 'open') return <Checkout key={slug} slug={slug} />;

  const requestHeaders = await headers();
  const requestHost = (requestHeaders.get('x-forwarded-host') || requestHeaders.get('host'))?.split(',')[0].trim();
  const requestedHostname = requestHost && URL.parse(`https://${requestHost}`)?.hostname.replace(/^www\./, '');
  const racePath = `/carreras/${legacyRace.slug}/`;
  const previousPage = new URL(racePath, wordpressSite);
  const legacyLink = requestedHostname && previousPage.hostname.replace(/^www\./, '') !== requestedHostname
    ? previousPage.href : null;

  return (
    <PublicSite active="/carreras">
      <section className="mx-auto max-w-4xl px-6 pt-10 pb-20 sm:px-10">
        <header className={journey.photoContext}>
          <h1 className="text-4xl font-black tracking-tight sm:text-6xl">{legacyRace.title}</h1>
          <RacePhoto fallback={slug === 'atleta-playero-5k' ? actvPhotography.beachRun : actvPhotography.roadRunners}
            className={journey.contextPhoto} sizes="(max-width: 620px) 95vw, 40vw" />
        </header>
        {availability === 'missing'
          ? <p className="mt-5 text-lg">Esta carrera forma parte del archivo de ACTV.</p>
          : <p className="mt-5 text-lg" role="alert">No pudimos comprobar si las inscripciones están abiertas. Intenta de nuevo.</p>}
        <div className="mt-7 flex flex-wrap gap-4">
          <Link href={`${racePath}?pago=retomar`} className="font-semibold underline underline-offset-4">Consultar un pedido</Link>
          {availability === 'unavailable' && <a data-actv-nav-item="tabs" href={racePath}>Volver a intentar</a>}
          {legacyLink && <a data-actv-nav-item="tabs" href={legacyLink}>Ver ficha original</a>}
          <Link href="/inicio#race-archive-title" className="self-center font-semibold underline underline-offset-4">Comunidad ACTV</Link>
        </div>
        <RacePhotoSequence id="archived-event-photo-moments" title="Más momentos del archivo ACTV"
          order={['start', 'course', 'community']} />
      </section>
    </PublicSite>
  );
}
