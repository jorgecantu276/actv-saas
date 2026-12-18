import styles from './published-copy.module.css';
import type { PublishedEditorial } from '../inicio/load-editorial';

export function PublishedCopy({ article }: { article: PublishedEditorial }) {
  return <div className={styles.copy} dangerouslySetInnerHTML={{ __html: article.body }} />;
}
