import Link from '@/shared/ui/RouteLink';
import { editionHref, flyerEditionId } from './edition-paths';
import { ChevronDown } from 'lucide-react';
import styles from './calendar.module.css';
import { flyerCalendar2027 } from './flyer-calendar';
import { calendarMatches } from './calendar-search';

export function FlyerCalendar({ terms = [] }: { terms?: string[] }) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros' }).format(new Date());
  const initialMonth = today.slice(0,4) === '2027' ? Number(today.slice(5,7)) - 1 : 0;
  const months = flyerCalendar2027.map(({ month, events }, index) => ({
    month, index, events: events.filter(([day, title]) => calendarMatches(terms, title, `${day} de ${month} de 2027`, `2027-${String(index + 1).padStart(2, '0')}-${day}`)),
  })).filter(({events}) => events.length > 0);
  const count = months.reduce((total, month) => total + month.events.length, 0);
  return (
    <>
      <p className={styles.calendarSource}>Matamoros / Tamaulipas · Carreras pedestres · Ciclismo · Triatlón · {count} {count === 1 ? 'fecha de referencia' : 'fechas de referencia'}</p>
      <div className={styles.publishedMonths}>
        {months.map(({ month, events, index }) => (
          <details key={month} open={terms.length > 0 || index === initialMonth}>
            <summary className={styles.communityMonth}>
              <span>{month} 2027</span>
              <span className={styles.monthCount}>{events.length} {events.length === 1 ? 'evento' : 'eventos'}</span>
              <ChevronDown size={18} data-actv-chevron aria-hidden="true" />
            </summary>
            <ul>
              {events.map(([day, title]) => (
                <li className={styles.publishedRace + ' ' + styles.flyerRace} key={day + title}>
                  <time dateTime={'2027-' + String(index + 1).padStart(2, '0') + '-' + day}
                    aria-label={day + ' de ' + month.toLowerCase() + ' de 2027'}>{day}</time>
                  <h3><Link href={editionHref(flyerEditionId('2027-' + String(index + 1).padStart(2, '0') + '-' + day, title))}>{title}</Link></h3>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      {months.length === 0 && <p className={styles.notice}>No hay eventos del cartel de 2027 que coincidan con la búsqueda.</p>}
      <div className={styles.calendarSource}>
        <p>* Por confirmar: aparece en una versión anterior, sin fecha visible o con lectura dudosa.</p>
        <p>Recopilación parcial de fotografías del 10/12/2026. No es calendario oficial definitivo.</p>
        <p>Las fechas no visibles no se consideran disponibles. Eventos sujetos a cambios.</p>
      </div>
    </>
  );
}
