'use client';

import { useState } from 'react';
import Link from '@/components/RouteLink';
import { ArrowUpRight, Search } from 'lucide-react';
import styles from './events.module.css';

type ResultEvent = { href: string; title: string; date: string; resultsHref?: string; galleryHref?: string };
const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-MX');

export function ResultsDirectory({ events }: { events: ResultEvent[] }) {
  const [query, setQuery] = useState('');
  const terms = normalize(query.trim()).split(/\s+/).filter(Boolean);
  const matches = events.filter(event => terms.every(term => normalize(event.title + ' ' + event.date).includes(term)));

  return <>
    <div className={styles.resultSearch}>
      <label htmlFor="result-search">Buscar carrera</label>
      <div><Search size={19} aria-hidden="true" /><input id="result-search" className="actv-control" type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Nombre de la carrera o fecha" /></div>
    </div>
    <p className={styles.resultCount} role="status">{matches.length} {matches.length === 1 ? 'carrera' : 'carreras'}</p>
    {matches.length ? <ul>{matches.map(event => <li key={event.href}>
      <span>{event.date}</span><strong>{event.title}</strong><div>
        {event.resultsHref && <Link href={event.resultsHref} aria-label={'Consultar resultados: ' + event.title}>Resultados <ArrowUpRight size={14} aria-hidden="true" /></Link>}
        {event.galleryHref && <Link href={event.galleryHref} aria-label={'Ver fotos: ' + event.title}>Fotos <ArrowUpRight size={14} aria-hidden="true" /></Link>}
      </div>
    </li>)}</ul> : <p>No encontramos carreras con esa búsqueda.</p>}
  </>;
}
