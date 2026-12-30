import Link from '@/shared/ui/RouteLink';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../../../shared/ui/public-site';
import { legacyRaceCoverage, legacyRacePages, storyHref, wordpressSite } from '../../../features/race-discovery/wordpress-content';
import { loadEditorial } from '../../../features/race-discovery/load-editorial';
import { PublishedCopy } from '../../../shared/ui/published-copy';
import { EditorialClose } from '../../../shared/ui/editorial-passage';
import { RaceDetailPhoto, RaceHeading } from '../../../features/registration/race-heading';
import layout from '../../../shared/ui/public-site.module.css';
import styles from '../../../features/race-discovery/race-journey.module.css';
import Checkout from '../../../features/registration/checkout';
import { publicRaceLookup, publicRaceHeader, decodePublicRaceMetadata } from '../../../features/race-discovery/public-race-route';

export async function generateMetadata({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ pago?: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const base: Metadata = { title: 'Inscripciones en línea | ACTV', referrer: 'no-referrer', robots: { index: false, follow: false } };
  if ((await searchParams).pago === 'retomar') return base;
  const forwarded = (await headers()).get(publicRaceHeader);
  // Non-archive requests already passed the pre-stream existence lookup. The
  // legacy article path skips that lookup, so read only its own public race.
  const lookup = forwarded === null ? await publicRaceLookup(slug) : null;
  const race = lookup ? lookup.kind === 'found' ? lookup.race : null : decodePublicRaceMetadata(forwarded,slug);
  const legacy = legacyRacePages.find(item => item.slug === slug);
  if (!race && !legacy) return base;
  const title = (race?.name ?? legacy?.title) + ' | ACTV';
  const description = race ? [race.date && raceDate(race.date), race.distance, race.venue].filter(Boolean).join(' · ') : 'Consulta esta carrera en el archivo ACTV.';
  const rawImage = race?.image_url ?? (legacy ? legacyRaceCoverage[legacy.slug]?.image : undefined);
  const configured = URL.parse(process.env.ACTV_APP_URL ?? '');
  const origin = configured?.protocol === 'https:' && !configured.username && !configured.password ? configured.origin : 'https://actv.mx';
  const image = rawImage?.startsWith('/historico/') ? origin + rawImage : rawImage;
  const imageUrl = image && URL.parse(image);
  const images = imageUrl && imageUrl.protocol === 'https:' && !imageUrl.username && !imageUrl.password ? [imageUrl.href] : undefined;
  return { ...base, title, description, openGraph: { title, description, type: 'website', ...(images && { images }) }, twitter: { card: 'summary_large_image', title, description, ...(images && { images }) } };
}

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
      signal: AbortSignal.timeout(3_000),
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
  const recoveringOrder = (await searchParams).pago === 'retomar';
  if (!legacyRace || recoveringOrder) {
    const preview = recoveringOrder ? null : decodePublicRaceMetadata((await headers()).get(publicRaceHeader), slug);
    return <Checkout key={slug} slug={slug} initialRecovery={recoveringOrder} initialName={preview?.name} />;
  }

  // Check the current checkout and pre-existing archive independently. An
  // available race never waits for historical editorial content.
  const racePath = `/carreras/${legacyRace.slug}/`;
  const articlePromise = loadEditorial(racePath, 'carreras');
  const [availability, requestHeaders] = await Promise.all([checkoutAvailability(slug), headers()]);
  if (availability === 'open') return <Checkout key={slug} slug={slug} />;

  const requestHost = (requestHeaders.get('x-forwarded-host') || requestHeaders.get('host'))?.split(',')[0].trim();
  const requestedHostname = requestHost && URL.parse(`https://${requestHost}`)?.hostname.replace(/^www\./, '');
  const coverage = legacyRaceCoverage[legacyRace.slug];
  const previousPage = new URL(racePath, wordpressSite);
  const legacyLink = requestedHostname && previousPage.hostname.replace(/^www\./, '') !== requestedHostname
    ? previousPage.href : null;
  const article = await articlePromise;

  return (
    <PublicSite editorial compact active="/carreras">
      <RaceHeading title={article?.title ?? legacyRace.title} eyebrow={availability === 'missing' ? 'Archivo de carreras ACTV' : undefined}
        meta={coverage && <time dateTime={coverage.date}>{raceDate(coverage.date)}</time>}
        action={<p>{availability === 'missing' ? 'Inscripción en línea no disponible' : 'Disponibilidad por confirmar'}</p>}>
        <Link className={layout.textLink} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
        {coverage && <Link className={layout.textLink} href={storyHref(coverage.path)}>Ver crónica <ArrowUpRight size={16} aria-hidden="true" /></Link>}
        <Link className={layout.textLink} href="/mi-actv?pedidos=1#pedidos">Consultar un pedido</Link>
      </RaceHeading>
      <RaceDetailPhoto src={coverage?.image} alt={coverage?.alt} />
      <article className={layout.wrap + ' ' + layout.page + ' ' + styles.raceDetailBody}>
        <section className={layout.note} aria-label="Estado de inscripciones" role={availability === 'unavailable' ? 'alert' : undefined}>
          <strong>{availability === 'missing' ? 'Ficha del archivo de carreras ACTV' : 'Inscripción no comprobada'}</strong>
          <p>{availability === 'missing' ? 'Esta ficha no tiene inscripción en línea en ACTV.' : 'No pudimos comprobar si las inscripciones están abiertas. Intenta de nuevo.'}</p>
          {article && <p>Las fechas y los precios del cartel corresponden a la publicación original.</p>}
        </section>
        {(availability === 'unavailable' || (!coverage && legacyLink && !article)) && <div className={layout.actions} data-editorial-reveal data-editorial-enter-children>
          {availability === 'unavailable' && <a data-actv-command="primary" href={racePath}>Volver a intentar</a>}
          {!coverage && legacyLink && !article && (
            <a className={layout.textLink} href={legacyLink}>Ver ficha original <ArrowUpRight size={16} aria-hidden="true" /></a>
          )}
        </div>}
        {article && <div data-editorial-reveal data-editorial-enter-children><PublishedCopy article={article} /></div>}
      </article>
      <EditorialClose title="Más carreras" headingId="archived-races-title">
        {article && legacyLink && <a className={layout.textLink} href={legacyLink}>Ver ficha original <ArrowUpRight size={16} aria-hidden="true" /></a>}
        <Link className={layout.textLink} href="/eventos#cronicas">Más crónicas de ACTV <ArrowRight size={16} aria-hidden="true" /></Link>
        <Link data-actv-command="primary" href="/carreras">Calendario <ArrowRight size={16} aria-hidden="true" /></Link>
      </EditorialClose>
    </PublicSite>
  );
}
