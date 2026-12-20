'use client';

import Link from 'next/link';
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
  return <Link {...props} href={href} onNavigate={event => {
    let prevented = false;
    onNavigate?.({ preventDefault() { prevented = true; event.preventDefault(); } });
    if (!prevented && typeof href === 'string') announceRouteNavigation(href);
  }} />;
}
