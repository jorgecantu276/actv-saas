import Link from 'next/link';
import type { Metadata } from 'next';
import { PublicSite } from '../_pagos/public-site';
import styles from '../acceso/entry.module.css';

export const metadata: Metadata = { title: 'Para organizadores | ACTV' };

export default function OrganizerServicePage() {
  return (
    <PublicSite active="/para-organizadores">
      <section className={styles.page} aria-labelledby="organizer-title">
        <p className={styles.kicker}>ACTV para organizadores</p>
        <h1 id="organizer-title">Tu carrera. Tu comunidad.</h1>
        <p>Prepara tus carreras, administra inscripciones y acompaña a los corredores durante el evento.</p>
        <Link className={styles.primary} href="/organizadores">Entrar como organizador</Link>
        <div className={styles.options}>
          <div><strong>Prepara tu carrera</strong><span>Configura la información y revisa cómo se mostrará.</span></div>
          <div><strong>Da seguimiento</strong><span>Consulta inscripciones y organiza la operación.</span></div>
          <div><strong>Recibe pagos</strong><span>Conecta tu cuenta de cobro para tus eventos.</span></div>
        </div>
      </section>
    </PublicSite>
  );
}
