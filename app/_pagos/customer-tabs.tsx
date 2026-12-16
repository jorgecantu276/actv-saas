import Link from 'next/link';
import { CalendarDays, House, Ticket, UserRound } from 'lucide-react';
import styles from './customer-tabs.module.css';

const destinations = [
  { href: '/inicio', label: 'Inicio', icon: House },
  { href: '/carreras', label: 'Carreras', icon: CalendarDays },
  { href: '/mi-actv?pedidos=1', label: 'Mis folios', icon: Ticket },
  { href: '/mi-actv', label: 'Mi ACTV', icon: UserRound },
] as const;

export function CustomerTabs({ active, placement }: { active?: string; placement: 'toolbar' | 'dock' }) {
  return (
    <nav className={styles[placement]} aria-label="Navegación ACTV">
      {destinations.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} prefetch={placement === 'dock' ? false : undefined} data-actv-nav-item="tabs" aria-current={href === active ? 'page' : undefined}>
          <Icon size={20} strokeWidth={1.65} aria-hidden="true" />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
