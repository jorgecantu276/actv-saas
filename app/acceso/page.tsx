import Link from 'next/link';
import type { Metadata } from 'next';
import { PublicSite } from '../_pagos/public-site';
import styles from './entry.module.css';

export const metadata: Metadata = { title: 'Ingresar | ACTV' };

export default function AccessPage() {
  return (
    <PublicSite active="/acceso">
      <section className={styles.page} aria-labelledby="access-title">
        <p className={styles.kicker}>Tu cuenta ACTV</p>
        <h1 id="access-title">Entra a tu espacio.</h1>
        <p>Elige cómo quieres ingresar.</p>
        <div className={styles.options}>
          <Link href="/mi-actv"><strong>Corredor</strong><span>Consulta tus inscripciones y tu historial.</span><span>Ingresar</span></Link>
          <Link href="/organizadores"><strong>Organizador</strong><span>Administra tus carreras y cobros.</span><span>Ingresar</span></Link>
          <Link href="/operaciones"><strong>Staff</strong><span>Accede a las herramientas de operación.</span><span>Ingresar</span></Link>
        </div>
        <p>¿Organizas una carrera? <Link className={styles.textLink} href="/para-organizadores">Conoce ACTV para organizadores</Link>.</p>
      </section>
    </PublicSite>
  );
}
