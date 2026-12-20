import Link from '@/components/RouteLink';
import { ArrowRight } from 'lucide-react';
import { PublicSite } from '../../_pagos/public-site';
import layout from '../../_pagos/public-site.module.css';

export default function MissingAchievement() {
  return (
    <PublicSite editorial compact task>
      <section className={layout.wrap + ' ' + layout.page} aria-labelledby="logro-no-disponible">
        <h1 id="logro-no-disponible" className={layout.title}>Logro no disponible</h1>
        <p className={layout.note}>El logro puede haber dejado de compartirse o el enlace estar incompleto. Entra a Mi ACTV para consultar tus asistencias.</p>
        <div className={layout.actions}>
          <Link href="/mi-actv#pasaporte" data-actv-command="primary">
            Ir a Mi ACTV <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </PublicSite>
  );
}
