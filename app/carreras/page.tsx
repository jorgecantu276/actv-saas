import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../_pagos/public-site';
import { loadPublicRaces, type PublicRace } from '../_pagos/public-races';
import { raceArchive } from '../inicio/wordpress-content';
import { RacePhoto } from '../_pagos/race-art';
import { actvPhotography } from '../_pagos/race-photography';
import { RacePhotoSequence } from '../_pagos/race-photo-sequence';
import styles from './calendar.module.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calendario de carreras | ACTV' };

const price = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const monthLabel = new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayOfWeek = new Intl.DateTimeFormat('es-MX', { weekday: 'short', timeZone: 'UTC' });
const archivePhoto = raceArchive[0];

function groupByMonth(races: PublicRace[]) {
  const months = new Map<string, PublicRace[]>();
  for (const race of races) {
    const month = race.date.slice(0, 7);
    const entries = months.get(month);
    if (entries) entries.push(race);
    else months.set(month, [race]);
  }
  return months;
}

function searchKey(value: string) {
  return value.toLocaleLowerCase('es-MX').normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

function raceAvailability(race: PublicRace) {
  if (race.phase === 'cancelled') return 'Cancelada';
  if (race.phase === 'postponed') return 'Aplazada';
  if (race.sales_paused) return 'Inscripciones pausadas';
  if (race.available <= 0) return 'Sin lugares disponibles';
  return `Desde ${price.format(race.price / 100)}`;
}

export default async function RacesPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { races, unavailable } = await loadPublicRaces();
  const { q } = await searchParams;
  const search = typeof q === 'string' ? q.trim().slice(0, 80) : '';
  const terms = searchKey(search).split(/\s+/).filter(Boolean);
  const results = terms.length ? races.filter(race => {
    const searchable = searchKey([race.name, race.distance, race.venue].filter(Boolean).join(' '));
    return terms.every(term => searchable.includes(term));
  }) : races;
  return (
    <PublicSite active="/carreras">
      <div className={styles.page}>
        <header className={styles.calendarHero}>
          <h1 className={styles.title}>Calendario de carreras</h1>
          <RacePhoto fallback={actvPhotography.roadRunners} className={styles.calendarHeroPhoto} decorative priority sizes="(max-width: 720px) 95vw, 70vw" />
        </header>
        <div className={styles.layout}>
          <section aria-labelledby="upcoming-races">
            <h2 id="upcoming-races" className={styles.sectionTitle}>Próximas carreras</h2>
            {!unavailable && races.length > 0 && <form method="get" action="/carreras" className={styles.search}>
              <label htmlFor="race-search">Buscar por carrera, distancia o sede</label>
              <div>
                <input className="actv-control" id="race-search" name="q" type="search" maxLength={80} defaultValue={search} />
                <button data-actv-command="secondary" type="submit">Buscar</button>
                {search && <Link data-actv-nav-item="tabs" href="/carreras" className={styles.textLink}>Limpiar búsqueda</Link>}
              </div>
            </form>}
            {unavailable ? (
              <div className={styles.notice}>
                <p role="alert">No pudimos cargar las carreras.</p>
                <form action="/carreras" method="get">
                  <button data-actv-command="text" type="submit" className={styles.textLink}>Volver a cargar</button>
                </form>
              </div>
            ) : races.length === 0 ? (
              <p className={styles.notice}>Aún no hay carreras publicadas en el calendario.</p>
            ) : results.length === 0 ? (
              <p className={styles.notice}>No hay carreras que coincidan con «{search}».</p>
            ) : (
              <div className={styles.months}>
                {Array.from(groupByMonth(results), ([month, entries]) => (
                  <section key={month} aria-labelledby={'race-month-' + month}>
                    <h3 id={'race-month-' + month} className={styles.month}>
                      {monthLabel.format(new Date(month + '-01T12:00:00Z'))}
                    </h3>
                    <ul className={styles.races} role="list">
                      {entries.map((race) => (
                        <li key={race.event_id} className={styles.race}>
                          <div className={styles.raceLead}>
                            <RacePhoto src={race.image_url} fallback={actvPhotography.roadRunners} decorative
                              className={styles.racePhoto} sizes="64px" />
                            <time dateTime={race.date} className={styles.date}>
                              <span className="sr-only">{raceDate(race.date)}</span>
                              <span aria-hidden="true">{dayOfWeek.format(new Date(race.date + 'T12:00:00Z'))}</span>
                              <strong aria-hidden="true">{race.date.slice(8, 10)}</strong>
                            </time>
                          </div>
                          <div className={styles.raceDetails}>
                            <h4>{race.name}</h4>
                            {race.distance && race.distance !== 'Por confirmar' && <p>{race.distance}</p>}
                            {(race.venue || race.start_time) && <p>{[race.venue, race.start_time?.slice(0, 5)].filter(Boolean).join(' · ')}</p>}
                          </div>
                          <div className={styles.entry}>
                            <span>{raceAvailability(race)}</span>
                            <Link data-actv-command="secondary" href={'/carreras/' + encodeURIComponent(race.slug)}>
                              Ver carrera<span className="sr-only"> {race.name}</span> <ArrowUpRight size={16} aria-hidden="true" />
                            </Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </section>
          <aside className={styles.archive} aria-labelledby="calendar-archive">
            <h2 id="calendar-archive" className={styles.sectionTitle}>Comunidad ACTV</h2>
            <figure>
              <div className={styles.photo}>
                <Image
                  src={archivePhoto.image}
                  alt={archivePhoto.alt}
                  fill
                  loading="eager"
                  sizes="(min-width: 944px) 16rem, (max-width: 336px) calc(100vw - 3rem), 18rem"
                  className="object-cover"
                />
              </div>
              <figcaption>{archivePhoto.title}</figcaption>
            </figure>
            <Link data-actv-nav-item="tabs" href="/inicio#race-archive-title" className={styles.textLink}>
              Ver archivo de carreras <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </aside>
        </div>
        <RacePhotoSequence id="calendar-photo-moments" title="Así se corren nuestras carreras"
          order={['preparation', 'course', 'podium']} />
      </div>
    </PublicSite>
  );
}
