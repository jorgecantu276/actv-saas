import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { actvDisplay } from './public-type';
import { CustomerTabs } from './customer-tabs';
import { ActvMasthead } from './actv-masthead';
import styles from './public-site.module.css';

export function PublicSite({ children, active }: { children: ReactNode; active?: string }) {
  return (
    <div data-actv-motion data-actv-december data-actv-customer className={actvDisplay.variable + ' ' + styles.site}>
      <a className={styles.skip} href="#contenido-actv">Ir al contenido</a>
      <ActvMasthead mobileDock
        navigation={<CustomerTabs active={active} placement="toolbar" />}
        actions={<Link data-actv-nav-item="tabs" className={styles.account} href="/organizadores"
            aria-current={active === '/organizadores' ? 'page' : undefined}>
            Organizadores <ArrowUpRight size={15} aria-hidden />
          </Link>}
      />
      <main id="contenido-actv" data-actv-entry tabIndex={-1}>{children}</main>
      <CustomerTabs active={active} placement="dock" />
    </div>
  );
}

export { raceDate } from './race-date';
