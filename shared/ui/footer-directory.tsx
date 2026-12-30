'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import styles from './actv-footer.module.css';

export function FooterDirectory({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return <>
    <button type="button" className={styles.directoryToggle} aria-expanded={expanded}
      aria-controls="actv-directory" onClick={() => setExpanded(!expanded)}>
      Más de ACTV <ChevronDown size={18} aria-hidden="true" />
    </button>
    <div id="actv-directory" data-expanded={expanded} className={styles.directoryLinks}>{children}</div>
  </>;
}
