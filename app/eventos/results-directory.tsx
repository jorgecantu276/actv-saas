'use client';

import { timingIndex } from '@/features/race-discovery/race-results';
import { calendarSearchTerms, calendarMatches } from '@/features/race-discovery/calendar-search';
import { useState } from 'react';
import { RaceActions } from './race-actions';
import { ArrowUpRight, Search } from 'lucide-react';
import styles from './events.module.css';

type ResultEvent = { href: string; title: string; date: string; resultsHref: string; galleryHref?: string };
const dateFormat = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const displayDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? dateFormat.format(new Date(date)) : date;

export function ResultsDirectory({ events }: { events: ResultEvent[] }) {
  const [query, setQuery] = useState('');
  const terms = calendarSearchTerms(query.trim());
  const matches = events.filter(event => calendarMatches(terms, event.title, event.date, displayDate(event.date)));

  return <>
    <div className={styles.resultSearch}>
      <label htmlFor="result-search">Buscar carrera</label>
      <div><Search size={19} aria-hidden="true" /><input id="result-search" className="actv-control" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar carrera o fecha" /></div>
    </div>
    <p data-filtered={Boolean(query.trim()) || undefined} className={styles.resultCount} role="status">{matches.length} {matches.length === 1 ? 'carrera' : 'carreras'}</p>
    {matches.length ? <>
      <ul>{matches.map(event => <li key={event.href}>
        <span className={styles.resultDate}>{displayDate(event.date)}</span>
        <strong>{event.title}</strong>
        <RaceActions title={event.title} resultsHref={event.resultsHref} galleryHref={event.galleryHref} />
      </li>)}</ul></> : <div className={styles.emptyResults}>
      <p>No encontramos esa carrera. Prueba con el nombre o el año.</p>
      <button type="button" data-actv-command="text" onClick={() => setQuery('')}>Limpiar búsqueda</button>
      <a data-actv-command="secondary" href={timingIndex}>Buscar en Mi Tiempo Chip <ArrowUpRight size={14} aria-hidden="true" /></a>
    </div>}
  </>;
}
