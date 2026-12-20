import type { ReactNode } from 'react';
import layout from '../../shared/ui/public-site.module.css';
import styles from './story.module.css';

export function StoryMasthead({ title, date, gallery = false, children }: { title: ReactNode; date?: ReactNode; gallery?: boolean; children: ReactNode }) {
  return <header className={styles.masthead} data-gallery-masthead={gallery || undefined}>
    <div className={layout.wrap}>
      <nav className={styles.storyNav} aria-label="Explorar crónicas">{children}</nav>
      <div className={styles.storyTitle} data-editorial-reveal data-editorial-enter-children>
        {date && <p className={styles.date}>{date}</p>}
        <h1>{title}</h1>
      </div>
    </div>
  </header>;
}
