import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { PublicSite } from '../../_pagos/public-site';
import { RacePhoto } from '../../_pagos/race-art';
import { actvPhotography } from '../../_pagos/race-photography';
import { RacePhotoSequence } from '../../_pagos/race-photo-sequence';
import styles from '../../_pagos/race-journey.module.css';

export default function MissingAchievement() {
  return (
    <PublicSite>
      <section className="mx-auto max-w-4xl px-6 py-10 sm:py-16" aria-labelledby="logro-no-disponible">
        <header className={styles.photoContext}>
          <div>
            <h1 id="logro-no-disponible" className="text-3xl font-bold sm:text-5xl">Logro no disponible</h1>
            <p className="mt-3">Revisa el enlace o entra a Mi ACTV para ver tus asistencias.</p>
            <Link className="mt-4" href="/mi-actv" data-actv-command="primary">
              Ir a Mi ACTV <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
          <RacePhoto fallback={actvPhotography.beachRun} className={styles.contextPhoto} sizes="(max-width: 620px) 95vw, 40vw" />
        </header>
        <RacePhotoSequence id="unavailable-achievement-photo-moments" title="Fotos del archivo ACTV"
          order={['course', 'community']} />
      </section>
    </PublicSite>
  );
}
