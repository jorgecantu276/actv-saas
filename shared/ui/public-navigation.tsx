'use client';

import { PublicRouteLink as Link } from './public-route-link';
import { ChevronDown, Menu } from 'lucide-react';
import { useRef } from 'react';
import styles from './public-site.module.css';

const destinations = [
  { href: '/carreras', active: '/carreras', label: 'Calendario' },
  { href: '/eventos', active: '/eventos', label: 'Eventos' },
  { href: '/clubs', active: '/clubs', label: 'Clubes' },
  { href: '/eventos#resultados', active: '/resultados', label: 'Resultados' },
  { href: '/nosotros', active: '/nosotros', label: 'Nosotros' },
] as const;

export function PublicNavigation({ active, compact }: { active?: string; compact: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const links = destinations.filter(item => compact || item.active !== '/nosotros');
  const renderLinks = (close = false) => links.map(item => <Link key={item.href} href={item.href}
    aria-current={active === item.active ? item.active === '/resultados' ? 'location' : 'page' : undefined}
    onNavigate={close ? () => { if (menu.current) menu.current.open = false; } : undefined}>{item.label}</Link>);
  return <>
    <nav className={styles.editorialNav} aria-label="Navegación principal">{renderLinks()}</nav>
    {compact && <details ref={menu} className={styles.mobileNav} onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={event => {
      if (event.key === 'Escape' && menu.current?.open) {
        event.preventDefault();
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }
    }}>
      <summary><Menu size={19} aria-hidden="true" /> Menú <ChevronDown size={15} aria-hidden="true" /></summary>
      <nav aria-label="Navegación principal móvil">{renderLinks(true)}</nav>
    </details>}
  </>;
}
