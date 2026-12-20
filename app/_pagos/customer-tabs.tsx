import { PublicRouteLink as Link } from './public-route-link';
import styles from './customer-tabs.module.css';

const destinations = [
  { href: '/inicio', label: 'Inicio' },
  { href: '/carreras', label: 'Calendario' },
  { href: '/mi-actv?pedidos=1', label: 'Mis pedidos' },
  { href: '/mi-actv', label: 'Mi ACTV' },
] as const;

export function CustomerTabs({ active, accountOnly = false }: { active?: string; accountOnly?: boolean }) {
  return (
    <nav className={styles.toolbar} data-account-only={accountOnly || undefined} aria-label={accountOnly ? "Cuenta ACTV" : "Navegación ACTV"}>
      {(accountOnly ? destinations.slice(2) : destinations).map(({ href, label }) => (
        <Link key={href} href={href} data-actv-nav-item="tabs" aria-current={href === active ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
