'use client';

import { useState, type ComponentProps } from 'react';
import RouteLink from '@/components/RouteLink';

// Inicio and Calendario include current registration availability. Do not
// warm a full route snapshot for those or individual registration workflows.
const editorialRoutes = new Set(['/eventos', '/clubs', '/nosotros']);

type Props = Omit<ComponentProps<typeof RouteLink>, 'href'> & { href: string };

/** Keep the shared shell eligible for normal prefetching; fetch the full
 * editorial route only when the user shows intent. Account and payment routes
 * retain the normal Link contract and are never upgraded to full prefetch. */
export function PublicRouteLink({ href, prefetch, onPointerEnter, onFocus, ...props }: Props) {
  const [intent, setIntent] = useState(false);
  const editorial = editorialRoutes.has(href.split('#')[0]);
  const warm = () => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (editorial && prefetch !== false && props['aria-current'] !== 'page' && !connection?.saveData) setIntent(true);
  };

  return <RouteLink {...props} href={href} prefetch={intent && editorial && prefetch !== false ? true : prefetch}
    onPointerEnter={event => {
      onPointerEnter?.(event);
      if (!event.defaultPrevented && event.pointerType !== 'touch') warm();
    }}
    onFocus={event => {
      onFocus?.(event);
      if (!event.defaultPrevented) warm();
    }} />;
}
