import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '@/shared/ui/public-site';
import Link from '@/shared/ui/RouteLink';
import { RaceHeading } from '@/features/registration/race-heading';
import { editionHref } from '@/features/race-discovery/edition-paths';
import { lookupEdition } from '@/features/race-discovery/race-edition';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { openRegistrationOptions, registrationOptionLabel } from '@/features/race-discovery/public-community-calendar';
import { legacyRaceCoverage } from '@/features/race-discovery/wordpress-content';
import { legacyStoryPaths, storyHref } from '@/features/race-discovery/legacy-story-paths.mjs';
import layout from '@/shared/ui/public-site.module.css';
import styles from '@/features/race-discovery/race-journey.module.css';

type EditionPageProps = { params: Promise<{id: string}> };
export const dynamic = 'force-dynamic';

export async function generateMetadata({params}: EditionPageProps): Promise<Metadata> {
  const {id} = await params;
  const result = await lookupEdition(id);
  if (result.kind !== 'found') return { title: 'Edición de carrera | ACTV', robots: { index: false, follow: false } };
  const {name, year, date, status} = result.edition;
  return editorialMetadata(editionHref(id), name + ' · ' + year + ' | ACTV', [name, date && raceDate(date), status].filter(Boolean).join(' · '));
}

// Editorial links are scoped to the specific article whose published coverage supplied them.
const coverage: Record<string, { photos?: boolean; results?: string }> = {
  [legacyStoryPaths.rigo]: { photos: true, results: 'http://resultados.mitiempochip.com/?EvId=434&Opt=2' },
  [legacyStoryPaths.bennigans]: { photos: true, results: 'http://resultados.mitiempochip.com/?EvId=389&Opt=2' },
  [legacyStoryPaths.roadrunners]: { photos: true, results: 'https://www.mitiempochip.com/index.php?catid=2&id=32%3Aroadrunners-03-23-26&view=article' },
  [legacyStoryPaths.norteno]: { photos: true },
};

export default async function RaceEditionPage({params}: EditionPageProps) {
  const {id} = await params;
  const result = await lookupEdition(id);
  if (result.kind === 'missing') notFound();
  if (result.kind === 'redirect') redirect(editionHref(result.id));
  if (result.kind !== 'found') return <PublicSite editorial compact active="/carreras">
    <RaceHeading title="No pudimos cargar esta edición" meta="Vuelve a consultar en unos momentos.">
      <Link className={layout.textLink} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
    </RaceHeading>
    <div className={layout.wrap + ' ' + layout.page}><a href={editionHref(id)} className={layout.textLink}>Volver a intentar</a></div>
  </PublicSite>;

  const race = result.edition;
  const open = openRegistrationOptions(race.registrations);
  const unverified = race.registrations?.some(option => option.verificationUnavailable);
  const story = race.story && storyHref(race.story);
  const media = race.story && coverage[race.story];
  const photo = race.story && Object.values(legacyRaceCoverage).find(item => item?.path === race.story);
  return <PublicSite editorial compact active="/carreras">
    <RaceHeading title={race.name} eyebrow={'Edición ' + race.year}
      photo={photo ? {src:photo.image, alt:photo.alt} : undefined}
      meta={<>{race.date && <><time dateTime={race.date}>{raceDate(race.date)}</time> · </>}{race.status}</>}
      action={<div className={layout.actions + " " + styles.editionActions}>
        {open.map(option => <Link key={option.eventId} href={option.purchaseUrl} data-actv-command="primary">
          {open.length === 1 && race.registrations?.length === 1 ? 'Comprar folio' : 'Comprar folio · ' + registrationOptionLabel(option)}
          <ArrowUpRight size={16} aria-hidden="true" />
        </Link>)}
        {(!open.length || unverified) && <p>{unverified ? 'No pudimos comprobar la inscripción en línea' : race.emptyRegistration ?? 'Inscripción en línea no disponible'}</p>}
      </div>}>
      <Link className={layout.textLink} href="/carreras"><ArrowLeft size={16} aria-hidden="true" /> Calendario</Link>
      <Link className={layout.textLink} href="/registro/estado">Buscar mi folio</Link>
    </RaceHeading>
    <div id="informacion-carrera" className={layout.wrap + ' ' + layout.page + ' ' + styles.raceDetailBody}>
      <section className={layout.note} aria-labelledby="edition-details">
        <h2 id="edition-details">Información de la carrera</h2>
        {race.facts.map((fact, i) => <p key={i}>{fact}</p>)}
        {!race.facts.length && <p>La sede y los detalles de salida están por confirmar.</p>}
        {race.notices?.map((notice,i) => <p key={i}><strong>{notice}</strong></p>)}
        {race.poster && <a className={layout.textLink} href={race.poster}>Ver cartel <ArrowUpRight size={16} aria-hidden="true" /></a>}
      </section>
      {story && <section aria-labelledby="edition-coverage" className={layout.note}>
        <h2 id="edition-coverage">Después de la carrera</h2>
        <div className={layout.actions}>
          {media && media.results && <a className={layout.textLink} href={media.results}>Consultar resultados oficiales <ArrowUpRight size={16} aria-hidden="true" /></a>}
          {media && media.photos && <Link className={layout.textLink} href={story + '/fotos'}>Ver fotos de esta edición</Link>}
          <Link className={layout.textLink} href={story}>Leer crónica</Link>
        </div>
      </section>}
    </div>
  </PublicSite>;
}
