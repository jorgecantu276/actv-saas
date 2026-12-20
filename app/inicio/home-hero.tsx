import Image from 'next/image';
import Link from '@/components/RouteLink';
import { ArrowRight, CalendarDays, Medal, Camera } from 'lucide-react';
import { actvPhotography } from '../_pagos/race-photography';
import styles from './home.module.css';

export function HomeHero() {
  return <section className={styles.campaign} aria-labelledby="home-title">
    <div className={styles.campaignInner}>
      <div className={styles.campaignCopy}>
        <p className={styles.campaignLocation}>Matamoros · Tamaulipas</p>
        <h1 id="home-title">Tu carrera<br /> comienza aquí.</h1>
        <p>Encuentra tu próxima carrera, inscríbete y celebra cada meta con la comunidad ACTV.</p>
        <div className={styles.campaignActions}>
          <Link href="/carreras" className={styles.campaignPrimary}>Encontrar mi carrera <ArrowRight size={20} aria-hidden="true" /></Link>
          <Link href="/mi-actv" className={styles.campaignSecondary}>Mi ACTV <ArrowRight size={17} aria-hidden="true" /></Link>
        </div>
      </div>
      <figure className={styles.campaignPhoto}>
        <Image src={actvPhotography.startingLine.src} alt={actvPhotography.startingLine.alt} fill priority
          sizes="(max-width: 760px) 100vw, 58vw" />
        <figcaption>5K de los Contas · Archivo ACTV</figcaption>
      </figure>
    </div>
    <nav className={styles.homeQuickLinks} aria-label="Accesos para corredores">
      <Link href="#home-schedule"><CalendarDays aria-hidden="true" /> <span>Próximas carreras</span><ArrowRight size={18} aria-hidden="true" /></Link>
      <Link href="/eventos#resultados"><Medal aria-hidden="true" /> <span>Resultados</span><ArrowRight size={18} aria-hidden="true" /></Link>
      <Link href="/eventos#cronicas"><Camera aria-hidden="true" /> <span>Fotos y crónicas</span><ArrowRight size={18} aria-hidden="true" /></Link>
    </nav>
  </section>;
}
