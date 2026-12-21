import Image from 'next/image';
import Link from '@/shared/ui/RouteLink';
import { ArrowRight, CalendarDays, Medal, Camera } from 'lucide-react';

import styles from './home.module.css';
import { actvPhotography } from './race-photography';

export function HomeHero() {
  return <section className={styles.campaign} aria-labelledby="home-title">
    <div className={styles.campaignInner}>
      <div className={styles.campaignCopy}>
        <p className={styles.campaignLocation}>Carreras · Matamoros, Tamaulipas</p>
        <h1 id="home-title"><span>Tu carrera</span><span>comienza <em>aquí.</em></span></h1>
        <p>La emoción de cada salida, la fuerza de tu comunidad y tu próxima meta.</p>
        <div className={styles.campaignActions}>
          <Link href="/carreras" className={styles.campaignPrimary}>Encontrar mi carrera <ArrowRight size={20} aria-hidden="true" /></Link>
          <Link href="/registro/estado" className={styles.campaignSecondary}>Buscar mi folio <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </div>
      <figure className={styles.campaignPhoto} data-editorial-exit>
        <Image src={actvPhotography.startingLine.src} alt={actvPhotography.startingLine.alt} fill preload sizes="100vw" />
        <figcaption>{actvPhotography.startingLine.caption}</figcaption>
      </figure>
    </div>
    <nav className={styles.homeQuickLinks} aria-label="Accesos para corredores">
      <Link href="#home-schedule"><CalendarDays aria-hidden="true" /> <span>Próximas carreras</span><ArrowRight size={18} aria-hidden="true" /></Link>
      <Link href="/eventos#resultados"><Medal aria-hidden="true" /> <span>Resultados</span><ArrowRight size={18} aria-hidden="true" /></Link>
      <Link href="/eventos#cronicas"><Camera aria-hidden="true" /> <span>Fotos y crónicas</span><ArrowRight size={18} aria-hidden="true" /></Link>
    </nav>
  </section>;
}
