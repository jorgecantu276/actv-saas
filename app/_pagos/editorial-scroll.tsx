'use client';

import { useEffect, useRef } from 'react';

export function EditorialScroll() {
  const marker = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const parent = marker.current?.closest('[data-actv-page-shell]');
    if (!parent) return;
    const shell = parent;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let request = 0;

    function update() {
      request = 0;
      const viewport = window.innerHeight;
      const sections = Array.from(shell.querySelectorAll<HTMLElement>('[data-editorial-reveal]'));
      const departing = Array.from(shell.querySelectorAll<HTMLElement>('[data-editorial-exit]'));
      if (reduced.matches) {
        sections.forEach(section => section.style.removeProperty('--section-entry'));
        departing.forEach(section => section.style.removeProperty('--section-exit'));
        return;
      }
      const entries = sections.map(section =>
        Math.min(1, Math.max(0, (viewport - section.getBoundingClientRect().top) / Math.min(viewport * .4, 300)))
      );
      const exits = departing.map(section => {
        const bounds = section.getBoundingClientRect();
        return bounds.height > 0 ? Math.min(1, Math.max(0, -bounds.top / bounds.height)) : 0;
      });
      departing.forEach((section, index) => section.style.setProperty('--section-exit', String(exits[index])));
      sections.forEach((section, index) => section.style.setProperty('--section-entry', String(entries[index])));
    }

    function schedule() {
      if (!request) request = requestAnimationFrame(update);
    }

    const resize = new ResizeObserver(schedule);
    resize.observe(shell);
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    reduced.addEventListener('change', schedule);
    return () => {
      resize.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      reduced.removeEventListener('change', schedule);
      cancelAnimationFrame(request);
    };
  }, []);

  return <span ref={marker} hidden />;
}
