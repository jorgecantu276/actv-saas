import Image from 'next/image';
import { PublicRouteLink as Link } from './public-route-link';
import type { ReactNode } from 'react';
import styles from './actv-masthead.module.css';

export function ActvMasthead({ suite, href = '/inicio', navigation, utility, actions, pending, editorial, compact, homeCurrent, skipTo }: {
  suite?: string;
  href?: string;
  navigation?: ReactNode;
  utility?: ReactNode;
  actions?: ReactNode;
  pending?: boolean;
  editorial?: boolean;
  compact?: boolean;
  homeCurrent?: boolean;
  skipTo?: string;
}) {
  const mark = <>
    <Image src="/icon-public.png" alt="" width={64} height={64} loading="eager" />
    {suite && !editorial && <span>{suite}</span>}
  </>;
  return (
    <header id={compact ? undefined : "actv-top"} data-actv-masthead className={compact ? styles.compact : undefined} data-compact-masthead={compact || undefined} data-editorial={editorial || undefined}>
      {skipTo && <a className={styles.skip} href={'#' + skipTo}>Ir al contenido</a>}
      <div className={styles.toolbar}>
        {utility && <div className={styles.utility}>{utility}</div>}
        {pending ? <span className={styles.brand} aria-label="ACTV">{mark}</span> :
          <Link href={href} className={styles.brand} aria-current={homeCurrent ? 'page' : undefined} aria-label={suite ? `ACTV · ${suite}` : 'Inicio de ACTV'}>{mark}</Link>}
        {navigation && <div className={styles.navigation}>{navigation}</div>}
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </header>
  );
}
