import Image from 'next/image';
import { FooterDirectory } from './footer-directory';
import { PublicRouteLink as Link } from './public-route-link';
import { ArrowUp, ArrowUpRight } from 'lucide-react';
import { wordpressAccountLinks, wordpressSite } from '../../features/race-discovery/wordpress-content';
import styles from './actv-footer.module.css';
import { WhatsAppSignup } from './whatsapp-signup';

export function ActvFooter({ workspaceHref, editorial = false, runner = false, compact = false, task = false }: { workspaceHref?: string; editorial?: boolean; runner?: boolean; compact?: boolean; task?: boolean }) {
  const showSignup = editorial && !runner && !workspaceHref && !task;
  const signup = showSignup && <WhatsAppSignup />;

  return (
    <footer className={styles.footer} data-editorial-footer={editorial || undefined} data-runner-footer={runner || undefined}
      data-public-footer={showSignup || undefined} data-compact-footer={compact || undefined} data-task-footer={task || undefined} data-editorial-reveal={editorial && !task || undefined}>
      <div className={styles.wrap}>
        {!compact && signup}
        <div className={styles.groups} data-footer-directory>
          <div className={styles.brand}>
            <Link href="/inicio" aria-label="Inicio de ACTV"><Image src="/icon-public.png" alt="" width={54} height={54} /></Link>
            <p>{editorial && !runner ? 'Carreras, clubes y comunidad corredora.' : 'Matamoros, Tamaulipas'}</p>
          </div>
          <FooterDirectory>
            {workspaceHref ? (
              <nav aria-label="Enlaces de trabajo" className={styles.workspaceLinks}>
                <h2>ACTV</h2>
                <Link href={workspaceHref}>Operaciones</Link>
                <Link href="/organizadores">Organizadores</Link>
                <Link href="/inicio">Sitio de carreras</Link>
              </nav>
            ) : task ? (
              <nav aria-label="Recursos de ACTV" className={styles.taskLinks}>
                <Link href="/carreras">Calendario</Link>
                <Link href="/mi-actv">Mi ACTV</Link>
                <Link href="/mi-actv?pedidos=1#pedidos" prefetch={false}>Mis pedidos y folios</Link>
                <Link href="/eventos#cronicas">Fotos y crónicas</Link>
                <details className={styles.legacy}>
                  <summary>Cuenta del sitio anterior</summary>
                  <ul>{wordpressAccountLinks.map(({ path, title }) => <li key={path}><a href={wordpressSite + path}>{title}</a></li>)}</ul>
                </details>
              </nav>
            ) : editorial && !runner ? (
              <>
                <nav aria-label="Carreras">
                  <h2>Carreras</h2>
                  <Link href="/carreras">Calendario</Link>
                  <Link href="/eventos">Eventos</Link>
                  <Link href="/eventos#cronicas">Crónicas</Link>
                  <Link href="/eventos#resultados">Resultados</Link>
                </nav>
                <nav aria-label="Comunidad">
                  <h2>Comunidad</h2>
                  <Link href="/clubs">Clubes</Link>
                  <Link href="/nosotros">Nosotros</Link>
                  <Link href="/nosotros#cotizar">Contacto y cotizaciones</Link>
                  <a href="#novedades-whatsapp">Novedades por WhatsApp</a>
                  <Link href="/organizadores">Organizadores</Link>
                </nav>
                <nav aria-label="Cuenta">
                  <h2>Cuenta</h2>
                  <Link href="/mi-actv">Mi ACTV</Link>
                  <Link href="/mi-actv?pedidos=1#pedidos" prefetch={false}>Mis pedidos y folios</Link>
                  <a href={wordpressSite + '/tienda/'}>Tienda ACTV</a>
                </nav>
              </>
            ) : (
              <>
                <nav aria-label="Carreras y comunidad">
                  <h2>Carreras</h2>
                  <Link href="/carreras">Calendario</Link>
                  <Link href="/eventos#cronicas">Fotos y crónicas</Link>
                  <Link href="/clubs">Clubes</Link>
                </nav>
                <nav aria-label="Cuenta y pedidos">
                  <h2>Mi ACTV</h2>
                  <Link href="/mi-actv">Pasaporte de carreras</Link>
                  <Link href="/mi-actv?pedidos=1#pedidos" prefetch={false}>Mis pedidos y folios</Link>
                  <details className={styles.legacy}>
                    <summary>Cuenta del sitio anterior</summary>
                    <ul>
                      {wordpressAccountLinks.map(({ path, title }) => <li key={path}><a href={wordpressSite + path}>{title}</a></li>)}
                    </ul>
                  </details>
                </nav>
                <nav aria-label="Recursos para organizadores">
                  <h2>Organizadores</h2>
                  <Link href="/organizadores">Publicar una carrera</Link>
                  <Link href="/nosotros">Servicios para eventos <ArrowUpRight size={13} aria-hidden="true" /></Link>
                  <a href={wordpressSite + '/tienda/'}>Tienda ACTV <ArrowUpRight size={13} aria-hidden="true" /></a>
                </nav>
              </>
            )}
          </FooterDirectory>
        </div>
        {compact && signup}
        <div className={styles.end}>
          <a href={wordpressSite}>actv.mx <ArrowUpRight size={13} aria-hidden="true" /></a>
          <Link href="/privacidad">Privacidad y ARCO</Link>
          <a href="#actv-top">Volver arriba <ArrowUp size={14} aria-hidden="true" /></a>
        </div>
      </div>
    </footer>
  );
}
