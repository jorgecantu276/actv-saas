import Link from '@/shared/ui/RouteLink';
import { editionHref, flyerEditions } from './edition-paths';
import styles from './calendar.module.css';
import { calendarMatches } from './calendar-search';
import { raceDate } from '@/shared/ui/race-date';

export function flyerRows(terms: string[]) {
  return flyerEditions.filter(event => calendarMatches(terms, event.name, event.date, raceDate(event.date))).map(event => ({
    date: event.date, hasRegistration: false,
    row: <li className={styles.publishedRace + ' ' + styles.communityRace} key={event.id}>
      <time dateTime={event.date} aria-label={raceDate(event.date)}>{event.date.slice(-2)}</time>
      <div>
        <h3><Link className={styles.editionLink} href={editionHref(event.id)}>{event.name}</Link></h3>
        <p>{event.tentative ? 'Fecha por confirmar' : 'Fecha de referencia'} · Sin inscripción en ACTV</p>
      </div>
    </li>,
  }));
}

export function FlyerSource() {
  return <div className={styles.calendarSource}>
        <p>Por confirmar: aparece en una versión anterior, sin fecha visible o con lectura dudosa.</p>
        <p>Recopilación parcial de fotografías del 10/12/2026. No es calendario oficial definitivo.</p>
        <p>Las fechas no visibles no se consideran disponibles. Eventos sujetos a cambios.</p>
      </div>;
}
