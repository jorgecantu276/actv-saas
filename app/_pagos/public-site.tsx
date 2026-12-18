import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { actvDisplay } from './public-type';
import { CustomerTabs } from './customer-tabs';
import { ActvMasthead } from './actv-masthead';
import { EditorialScroll } from './editorial-scroll';
import { ActvFooter } from './actv-footer';
import styles from './public-site.module.css';

export function PublicSite({ children, active, editorial = false, runner = false, compact = editorial, actions }: {
  children: ReactNode; active?: string; editorial?: boolean; runner?: boolean; compact?: boolean; actions?: ReactNode;
}) {
  return (
    <div data-actv-page-shell data-actv-motion={!editorial || undefined} data-actv-december data-actv-compact={compact || undefined}
      className={actvDisplay.variable + ' ' + styles.site + (editorial ? ' ' + styles.editorial : '') + (runner ? ' ' + styles.runner : '')}>
      {compact && <span id="actv-top" />}
      <a className={styles.skip} href="#contenido-actv">Ir al contenido</a>
      <ActvMasthead editorial compact={compact} homeCurrent={active === '/inicio'}
        utility={compact ? undefined : editorial
          ? <Link className={styles.utilityLink} href="/nosotros" aria-current={active === '/nosotros' ? 'page' : undefined}>Nosotros</Link>
          : <Link data-actv-nav-item="tabs" className={styles.account} href="/clubs">
              Clubes <ArrowUpRight size={15} aria-hidden="true" />
            </Link>}
        navigation={editorial ? <nav className={styles.editorialNav} aria-label="Navegación principal">
          <Link href="/carreras" aria-current={active === '/carreras' ? 'page' : undefined}>Calendario</Link>
          <Link href="/eventos" aria-current={active === '/eventos' ? 'page' : undefined}>Eventos</Link>
          <Link href="/clubs" aria-current={active === '/clubs' ? 'page' : undefined}>Clubes</Link>
          <Link href="/eventos#cronicas" aria-current={active === '/cronicas' ? 'location' : undefined}>Crónicas</Link>
          {compact && <Link href="/nosotros" aria-current={active === '/nosotros' ? 'page' : undefined}>Nosotros</Link>}
        </nav> : <CustomerTabs active={active} />}
        actions={actions ?? (runner
          ? <Link className={styles.utilityLink} href="/organizadores">Organizadores <ArrowUpRight size={14} aria-hidden="true" /></Link>
          : editorial
          ? <Link className={styles.utilityLink} href="/mi-actv">Mi ACTV <ArrowUpRight size={14} aria-hidden="true" /></Link>
          : <Link data-actv-nav-item="tabs" className={styles.account} href="/organizadores"
              aria-current={active === '/organizadores' ? 'page' : undefined}>
              Organizadores <ArrowUpRight size={15} aria-hidden="true" />
            </Link>)}
      />
      {runner && <div className={styles.runnerNavBand}><div className={styles.wrap + ' ' + styles.runnerNav}><CustomerTabs active={active} accountOnly={compact} /></div></div>}
      {editorial && <EditorialScroll />}
      <main id="contenido-actv" data-actv-entry tabIndex={-1}>{children}</main>
      <ActvFooter editorial={editorial} runner={runner} compact={compact} />
    </div>
  );
}

export { raceDate } from './race-date';
