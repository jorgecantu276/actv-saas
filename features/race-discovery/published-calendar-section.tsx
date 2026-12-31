import type { ReactNode } from 'react';
import Image from 'next/image';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { wordpressPaths, wordpressSite } from './wordpress-content';
import layout from '../../shared/ui/public-site.module.css';
import styles from './calendar.module.css';
import { loadPublishedCalendar } from './published-calendar';
import { calendarMatches } from './calendar-search';
import { archivedEditions, editionHref } from './edition-paths';
import { storyHref } from '@/features/race-discovery/legacy-story-paths.mjs';

export async function PublishedCalendar({ terms = [], empty }: { terms?: string[]; empty?: ReactNode }) {
  const calendar = await loadPublishedCalendar();
  const months = calendar.months.map(month => ({ ...month, races: month.races.filter(race =>
    calendarMatches(terms, race.name, month.name, '2026', ...race.lines)) })).filter(month => !terms.length || month.races.length > 0);
  const count = months.reduce((total, month) => total + month.races.length, 0);
  if (!count && terms.length) return empty ?? null;
  return (
    <>
      <div className={layout.sectionHead} data-editorial-enter>
        <h2 id="published-calendar-title" className={layout.sectionTitle}>{calendar.title}</h2>
        <a className={layout.textLink} href={wordpressSite + wordpressPaths.calendar}>
          Ver calendario original <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </div>
      {calendar.archived && <p className={styles.calendarSource}>Copia del calendario original publicada por ACTV, conservada el 18 de diciembre de 2026.</p>}
      <p className={styles.count}>{count} {count === 1 ? 'evento en el archivo' : 'eventos en el archivo'} · 2026</p>
      {months.length > 0 ? (
        <div className={styles.publishedMonths}>
          {months.map((month, index) => (
            <details key={month.name} open={terms.length > 0 || index === 0}>
              <summary className={styles.communityMonth}>
                <span>{month.name}</span><span className={styles.monthCount}>{month.races.length > 0 ? `${month.races.length} ${month.races.length === 1 ? 'evento' : 'eventos'}` : ''}</span>
                <ChevronDown size={18} data-actv-chevron aria-hidden="true" />
              </summary>
              {month.races.length ? (
                <ul>
                  {month.races.map((race, row) => {
                    const edition = archivedEditions.find(entry => entry.poster === race.poster);
                    const story = edition?.story;
                    return (
                      <li className={styles.publishedRace + ' ' + styles.archivedRace} key={race.name + row}>
                        {race.poster && (
                          <a className={styles.posterLink} href={race.poster} aria-label={'Ver cartel de ' + race.name}>
                            <span className={styles.posterPreview}>
                              <Image src={race.poster} alt="" fill sizes="(max-width: 700px) 94px, 156px" />
                            </span>
                            <span className={styles.posterCaption}>Ver cartel <ArrowUpRight size={14} aria-hidden="true" /></span>
                          </a>
                        )}
                        <div className={styles.raceDetails}>
                          <h3>{edition ? <a href={editionHref(edition.id)}>{race.name}</a> : race.name}</h3>
                          {race.lines.map((line, i) => <p key={i}>{line}</p>)}
                          {story && <a className={layout.textLink + ' ' + styles.archiveStoryLink} href={storyHref(story)}>Leer crónica <ArrowUpRight size={14} aria-hidden="true" /></a>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : month.placeholder && <p className={styles.notice}>{month.placeholder}</p>}
            </details>
          ))}
        </div>
      ) : <p className={styles.notice}>No hay eventos del archivo de 2026 que coincidan con la búsqueda.</p>}
    </>
  );
}
