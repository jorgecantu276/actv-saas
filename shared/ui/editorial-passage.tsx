import Image from 'next/image';
import type { ReactNode } from 'react';
import type { EditorialPhoto } from '../../features/race-discovery/race-photography';
import layout from './public-site.module.css';
import styles from './editorial-passage.module.css';

export function PassageHeading({ title, headingId, children }: { title: string; headingId: string; children?: ReactNode }) {
  return <header className={styles.heading}>
    <div className={layout.wrap + ' ' + layout.sectionHead}>
      <h2 id={headingId} className={layout.sectionTitle}>{title}</h2>
      {children}
    </div>
  </header>;
}

export function PassagePhoto({ children, compact = false }: { children: ReactNode; compact?: boolean }) {
  return <div className={styles.passage} data-editorial-reveal data-editorial-exit>
    <div className={layout.wrap + ' ' + styles.passagePhoto} data-passage-compact={compact || undefined}>
      {children}
    </div>
  </div>;
}

export function EditorialClose({ title, headingId, id, photo, photoLink, children }: {
  title: string; headingId: string; id?: string; photo?: EditorialPhoto; photoLink?: { href: string; label: string }; children: ReactNode;
}) {
  const picture = photo && <Image src={photo.src} alt={photo.alt} fill sizes="(max-width: 700px) 92vw, (max-width: 1450px) 48vw, 680px" />;
  return <section id={id} className={styles.close} aria-labelledby={headingId} data-editorial-reveal data-editorial-exit>
    <div className={layout.wrap + ' ' + styles.closeLayout} data-close-photo={Boolean(photo) || undefined}>
      <header className={styles.closeHeading} data-editorial-enter>
        <h2 id={headingId}>{title}</h2>
      </header>
      {photo && <figure className={styles.closeFigure}>
        {photoLink ? <a className={styles.closePhoto} href={photoLink.href} aria-label={photoLink.label}>{picture}</a>
          : <div className={styles.closePhoto}>{picture}</div>}
        <figcaption>{photo.caption}</figcaption>
      </figure>}
      <div className={styles.closeCopy} data-editorial-reveal>
        <div className={styles.closeActions} data-editorial-enter>{children}</div>
      </div>
    </div>
  </section>;
}
