'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { measureOperation } from '../performance';
import { routeNavigationEvent } from './RouteLink';

export default function RouteProgress() {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const routeKey = `${pathname}?${query}`;
  const [progress, setProgress] = useState({ routeKey, pending: false });
  if (progress.routeKey !== routeKey) setProgress({ routeKey, pending: false });
  const pending = progress.routeKey === routeKey && progress.pending;
  const started = useRef<number | null>(null);

  useEffect(() => {
    if (started.current !== null) {
      measureOperation('navigation', started.current);
      started.current = null;
    }
    let reveal: ReturnType<typeof setTimeout> | undefined;
    let expire: ReturnType<typeof setTimeout> | undefined;
    function clear() {
      clearTimeout(reveal);
      clearTimeout(expire);
    }
    function start() {
      clear();
      started.current = performance.now();
      // Instant navigation needs no flashing loading state. Preserve the page
      // being viewed until Next commits the destination.
      reveal = setTimeout(() => setProgress({ routeKey, pending: true }), 120);
      expire = setTimeout(() => {
        if (started.current !== null) measureOperation('navigation', started.current, false);
        started.current = null;
        setProgress({ routeKey, pending: false });
      }, 15000);
    }
    window.addEventListener(routeNavigationEvent, start);
    return () => { clear(); window.removeEventListener(routeNavigationEvent, start); };
  }, [routeKey]);

  return <div className="actv-navigation-progress" data-pending={pending || undefined}>
    {pending && <span role="status" className="sr-only">Abriendo página…</span>}
  </div>;
}
