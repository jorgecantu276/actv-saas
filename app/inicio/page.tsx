import Image from 'next/image';
import Link from 'next/link';
import type { Metadata } from 'next';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { PublicSite, raceDate } from '../_pagos/public-site';
import { loadPublicRaces } from '../_pagos/public-races';
import { RacePhoto } from '../_pagos/race-art';
import { actvPhotography } from '../_pagos/race-photography';
import journey from '../_pagos/race-journey.module.css';
import { additionalRaceArticles, raceArchive, wordpressAccountLinks, wordpressPaths, wordpressResources, wordpressSite } from './wordpress-content';
import styles from './home.module.css';

export const metadata: Metadata = {
  title: 'ACTV | Carreras en Matamoros',
  description: 'Descubre carreras en Matamoros, compra tu folio y guarda tus asistencias en Mi ACTV.',
};

export const dynamic = 'force-dynamic';
const price = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 2 });

export default async function PublicHome() {
  const { races, unavailable } = await loadPublicRaces();
  const featured = races.find((race) => race.available > 0 && !race.sales_paused && race.phase !== 'cancelled');
  const nextRaces = races.filter((race) => race.event_id !== featured?.event_id).slice(0, 3);
  return (
    <PublicSite active="/inicio">
      <section className={styles.hero} aria-labelledby="home-title">
        <div className={styles.heroCanvas}>
          <RacePhoto src={featured?.image_url} fallback={featured ? actvPhotography.runners : actvPhotography.podium}
            priority retainFrame sizes="100vw" className={styles.heroPhoto} />
          <div className={styles.heroCopy}>
            <p className={journey.kicker}>{featured ? 'Próxima carrera' : 'Matamoros, Tamaulipas'}</p>
            <h1 id="home-title">{featured?.name ?? 'Carreras en Matamoros'}</h1>
          </div>
        </div>
        <div className={styles.heroDetails}>
          <div className={styles.heroDetailsInner}>
            {featured ? (
              <div className={styles.raceFacts}>
                <time dateTime={featured.date}>{raceDate(featured.date)}</time>
                {featured.distance && featured.distance !== 'Por confirmar' && <span>{featured.distance}</span>}
                {featured.venue && <span>{featured.venue}</span>}
                <span>Desde {price.format(featured.price / 100)} MXN</span>
              </div>
            ) : <p>Encuentra tu próxima salida y empieza tu historia en Mi ACTV.</p>}
            <Link data-actv-command="primary" className={journey.action} href={featured ? '/carreras/' + encodeURIComponent(featured.slug) : '/carreras'}>
              {featured ? 'Ver carrera e inscripción' : 'Ver calendario'} <ArrowRight size={19} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      <section className={styles.schedule} aria-labelledby="home-schedule">
        <div className={styles.sectionHead}>
          <h2 id="home-schedule">Próximas carreras</h2>
          <Link data-actv-nav-item="tabs" href="/carreras" className={styles.textLink}>Ver calendario completo <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
        {nextRaces.length > 0 ? (
          <ul>
            {nextRaces.map((race) => (
              <li key={race.event_id}>
                <RacePhoto src={race.image_url} fallback={actvPhotography.contas} decorative
                  className={styles.schedulePhoto} sizes="64px" />
                <time dateTime={race.date}>{raceDate(race.date)}</time>
                <div className={styles.scheduleRace}>
                  <strong>{race.name}</strong>
                  <span>{[race.distance === 'Por confirmar' ? null : race.distance, race.venue].filter(Boolean).join(' · ')}</span>
                  {race.phase === 'cancelled' ? <span>Cancelada</span>
                    : race.sales_paused ? <span>{race.phase === 'postponed' ? 'Reprogramada · Ventas pausadas' : 'Ventas pausadas'}</span>
                    : race.available <= 0 ? <span>Sin lugares</span> : null}
                </div>
                <Link href={'/carreras/' + encodeURIComponent(race.slug)} aria-label={`Ver detalles de ${race.name}`}>
                  Ver detalles <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className={styles.scheduleEmpty}>{unavailable ? 'El calendario no está disponible en este momento.'
          : featured ? 'Esta es la única carrera anunciada por ahora.' : 'Aún no hay próximas carreras anunciadas.'}</p>}
      </section>

      <section className={styles.archive} aria-labelledby="race-archive-title">
        <div className={styles.sectionHead}>
          <h2 id="race-archive-title">Nuestra comunidad en la ruta</h2>
          <a data-actv-nav-item="tabs" className={styles.textLink} href={wordpressSite + wordpressPaths.archive}>Archivo de eventos <ArrowUpRight size={17} aria-hidden /></a>
        </div>
        <ul className={styles.stories}>
          {raceArchive.map(race => (
            <li key={race.path}>
              <article>
                <a href={wordpressSite + race.path} className={styles.storyLink}>
                  <Image src={race.image} alt={race.alt} width={768} height={512} sizes="(max-width: 480px) 90vw, (max-width: 940px) 45vw, 31vw" />
                  <div className={styles.storyCopy}>
                    <time dateTime={race.date}>{raceDate(race.date)}</time>
                    <h3>{race.title}</h3>
                    <ArrowUpRight size={18} aria-hidden />
                  </div>
                </a>
              </article>
            </li>
          ))}
        </ul>
        <details className={styles.otherStories}>
          <summary data-actv-disclosure>Más crónicas de 2026 <ArrowDown size={17} data-actv-chevron aria-hidden /></summary>
          <ul>
            {additionalRaceArticles.map((race) => (
              <li key={race.path}>
                <a href={wordpressSite + race.path}>{race.title}</a>
                <time dateTime={race.date}>{raceDate(race.date)}</time>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <Link href="/inicio" aria-label="Inicio de ACTV"><Image src="/icon-public.png" alt="" width={55} height={55} /></Link>
            <p>Matamoros, Tamaulipas</p>
          </div>
          <nav aria-label="Recursos para corredores">
            <h2>Corredores</h2>
            <Link href="/mi-actv">Mi pasaporte de carreras</Link>
            {wordpressResources.filter(({ href }) => href !== wordpressSite + wordpressPaths.services).map(({ href, title }) => (
              <a href={href} key={href}>{title}</a>
            ))}
          </nav>
          <nav aria-label="Recursos para organizadores">
            <h2>Organizadores</h2>
            <Link href="/organizadores">Publicar una carrera</Link>
            <a href={wordpressSite + wordpressPaths.services}>Servicios para eventos</a>
            <a href={wordpressSite + '/tienda/'}>Tienda ACTV</a>
          </nav>
          <details className={styles.legacy}>
            <summary data-actv-disclosure>Cuenta del sitio anterior</summary>
            <ul>
              {wordpressAccountLinks.map((link) => (
                <li key={link.path}><a href={wordpressSite + link.path}>{link.title}</a></li>
              ))}
            </ul>
          </details>
        </div>
      </footer>
    </PublicSite>
  );
}
