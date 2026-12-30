'use client';

import { useState, type ReactNode } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import RouteSearchForm from '@/shared/ui/RouteSearchForm';
import styles from './calendar.module.css';

export function CalendarFilters({ search, filters, children, availability }: {
  search: string; filters: number; children: ReactNode; availability: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  return <div className={styles.filterBar} data-expanded={expanded}>
    <RouteSearchForm action="/carreras#calendar-filters" className={styles.search} prefetch={false}>
      <label className="sr-only" htmlFor="race-search">Buscar en todo el calendario</label>
      <div>
        <input className="actv-control" id="race-search" name="q" type="search" placeholder="Carrera o sede" maxLength={80} defaultValue={search} />
        <button data-actv-command="primary" type="submit" aria-label="Buscar">
          <Search size={19} aria-hidden="true" /><span>Buscar</span>
        </button>
        <button className={styles.filterToggle} type="button" aria-controls="calendar-options availability-options"
          aria-expanded={expanded} onClick={() => setExpanded(current => !current)}>
          <SlidersHorizontal size={17} aria-hidden="true" />Filtros{filters > 0 && ' (' + filters + ')'}
        </button>
      </div>
      {children}
    </RouteSearchForm>
    {availability}
  </div>;
}
