import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './actv-masthead.module.css';

export function ActvMasthead({ suite, href = '/inicio', navigation, actions, pending, mobileDock }: {
  suite?: string;
  href?: string;
  navigation?: ReactNode;
  actions?: ReactNode;
  pending?: boolean;
  mobileDock?: boolean;
}) {
  const mark = <>
    <Image src="/icon-public.png" alt="" width={38} height={38} loading="eager" />
    {suite && <span>{suite}</span>}
  </>;
  return (
    <header data-actv-masthead data-mobile-dock={mobileDock || undefined}>
      <div className={styles.toolbar}>
        {pending ? <span className={styles.brand} aria-label="ACTV">{mark}</span> :
          <Link href={href} className={styles.brand} aria-label={suite ? `ACTV · ${suite}` : 'Inicio de ACTV'}>{mark}</Link>}
        {navigation && <div className={styles.navigation}>{navigation}</div>}
        {actions && <div className={styles.actions}>{actions}</div>}
      </div>
    </header>
  );
}
