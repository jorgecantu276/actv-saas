import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicSite } from '../../shared/ui/public-site';
import layout from '../../shared/ui/public-site.module.css';
import { loadPrivacyPolicy } from '@/shared/auth/server-privacy-policy';
import styles from './privacy.module.css';

export const metadata: Metadata = { title: 'Privacidad y derechos ARCO | ACTV' };
export const dynamic = 'force-dynamic';

async function PolicyContent() {
  const { policy, unavailable } = await loadPrivacyPolicy();
  return policy ? <>
    <p className={styles.version}>Versión ACTV-{policy.revision}</p>
    <dl className={styles.identity}>
      <div><dt>Responsable</dt><dd>{policy.controller_name}</dd></div>
      <div><dt>Domicilio</dt><dd>{policy.domicile}</dd></div>
      <div><dt>Contacto para privacidad</dt><dd><a href={'mailto:' + policy.arco_email}>{policy.arco_email}</a></dd></div>
    </dl>
    <article className={styles.text} aria-label="Texto del aviso">{policy.notice_text}</article>
    <section className={styles.rights} id="derechos-arco">
      <h2>Derechos ARCO</h2>
      <p>Puedes solicitar acceso, rectificación, cancelación u oposición al tratamiento de tus datos personales, o solicitar la revocación de un consentimiento, cuando corresponda.</p>
      <p>Escribe al contacto oficial indicando el derecho que deseas ejercer. El responsable te informará cómo acreditar tu identidad y tramitar tu solicitud por un medio adecuado.</p>
      <a data-actv-command="primary" href={'mailto:' + policy.arco_email + '?subject=' + encodeURIComponent('Solicitud de privacidad ACTV')}>Contactar al responsable</a>
      <p>Si deseas cancelar tu cuenta de Mi ACTV, solicita su cierre al responsable de privacidad. El equipo verificará tu identidad y te indicará el proceso aplicable a tus datos y comprobantes.</p>
      <a href={'mailto:' + policy.arco_email + '?subject=' + encodeURIComponent('Solicitud de cancelación de cuenta Mi ACTV')}>Solicitar cierre de cuenta</a>
    </section>
  </> : <section className={styles.pending} role="status">
    <h2>{unavailable ? 'Aviso temporalmente no disponible' : 'Aviso pendiente de publicación'}</h2>
    <p>{unavailable ? 'No pudimos consultar el aviso publicado. Intenta más tarde.' : 'ACTV todavía no ha publicado el aviso y el contacto oficial en este sitio.'}</p>
  </section>;
}

export default function PrivacyPage() {
  return <PublicSite editorial compact task>
    <div className={layout.wrap+' '+styles.document}>
      <header><h1>Aviso de privacidad</h1></header>
      <Suspense fallback={<p className={styles.version} role="status">Consultando aviso publicado…</p>}>
        <PolicyContent />
      </Suspense>
    </div>
  </PublicSite>;
}
