'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { ComponentProps } from 'react';

export const routeNavigationEvent = 'actv:route-navigation';

/** Announce a real client navigation without intercepting the Next router. */
export function announceRouteNavigation(href: string) {
  try {
    const destination = new URL(href, window.location.href);
    if (destination.origin !== window.location.origin ||
      (destination.pathname === window.location.pathname && destination.search === window.location.search)) return;
    window.dispatchEvent(new Event(routeNavigationEvent));
  } catch { /* Invalid and external URLs remain the router's responsibility. */ }
}

type RouteLinkProps = ComponentProps<typeof Link>;

export default function RouteLink({ href, onNavigate, ...props }: RouteLinkProps) {
  const [intent, setIntent] = useState(false);
  const edition = typeof href === 'string' && href.startsWith('/carreras/edicion/');
  const deferred = edition && props.prefetch === undefined && !intent;
  return <Link {...props} href={href} prefetch={deferred ? false : props.prefetch}
    onMouseEnter={event => { if (deferred) setIntent(true); props.onMouseEnter?.(event); }}
    onFocus={event => { if (deferred) setIntent(true); props.onFocus?.(event); }}
    onTouchStart={event => { if (deferred) setIntent(true); props.onTouchStart?.(event); }}
    onNavigate={event => {
    let prevented = false;
    onNavigate?.({ preventDefault() { prevented = true; event.preventDefault(); } });
    if (!prevented && typeof href === 'string') announceRouteNavigation(href);
  }} />;
}
