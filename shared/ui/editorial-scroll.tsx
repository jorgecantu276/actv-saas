'use client';

import { useEffect, useRef, type ReactNode } from 'react';

// Streamed stories can be observed before React has attached to their markup.
// Register the article only after hydration, before the observer writes styles.
export function EditorialArticle({ className, children }: { className: string; children: ReactNode }) {
  const article = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = article.current;
    if (!node) return;
    node.setAttribute('data-editorial-reveal', '');
    return () => node.removeAttribute('data-editorial-reveal');
  }, []);
  return <article ref={article} className={className}>{children}</article>;
}

export function EditorialScroll() {
  const marker = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const parent = marker.current?.closest('[data-actv-page-shell]');
    if (!parent) return;
    const shell = parent;
    // Narrow reading surfaces remain stable while users scroll between tasks.
    // Ordinary button and navigation feedback still uses the shared CSS.
    const reduced = matchMedia('(prefers-reduced-motion: reduce), (max-width: 760px)');
    const sections = new Map<HTMLElement, { reveal: boolean; exit: boolean }>();
    const nearby = new Set<HTMLElement>();
    const pending = new Set<HTMLElement>();
    let request = 0;

    function update() {
      request = 0;
      if (reduced.matches) return;
      const viewport = window.innerHeight;
      const visible = new Set([...nearby, ...pending]);
      pending.clear();
      // Read bounds together before writing styles, and restrict scroll work
      // to the visible vicinity of the viewport. Detached nodes are removed
      // on the next mutation observation.
      const measurements = Array.from(visible).map(section => ({ section, bounds: section.getBoundingClientRect() }));
      measurements.forEach(({ section, bounds }) => {
        const motion = sections.get(section);
        if (motion?.reveal) {
          const entry = Math.min(1, Math.max(0, (viewport - bounds.top) / Math.min(viewport * .4, 300)));
          const value = String(entry);
          if (section.style.getPropertyValue('--section-entry') !== value) section.style.setProperty('--section-entry', value);
        }
        if (motion?.exit) {
          const exit = bounds.height > 0 ? Math.min(1, Math.max(0, -bounds.top / bounds.height)) : 0;
          const value = String(exit);
          if (section.style.getPropertyValue('--section-exit') !== value) section.style.setProperty('--section-exit', value);
        }
      });
    }

    function schedule() {
      if (!reduced.matches && !request) request = requestAnimationFrame(update);
    }

    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const section = entry.target as HTMLElement;
        if (!sections.has(section)) continue;
        if (entry.isIntersecting) nearby.add(section);
        else nearby.delete(section);
        // Apply the final entry/exit position once as a section leaves view.
        pending.add(section);
      }
      schedule();
    }, { rootMargin: '300px 0px' });

    function collect() {
      const next = new Set(shell.querySelectorAll<HTMLElement>('[data-editorial-reveal], [data-editorial-exit]'));
      for (const [section] of sections) {
        if (next.has(section)) continue;
        observer.unobserve(section);
        sections.delete(section);
        nearby.delete(section);
        pending.delete(section);
      }
      for (const section of next) {
        const reveal = section.hasAttribute('data-editorial-reveal');
        const exit = section.hasAttribute('data-editorial-exit');
        if (!sections.has(section)) observer.observe(section);
        if (!reveal) section.style.removeProperty('--section-entry');
        if (!exit) section.style.removeProperty('--section-exit');
        sections.set(section, { reveal, exit });
        pending.add(section);
      }
      schedule();
    }

    function motionChanged() {
      if (reduced.matches) {
        cancelAnimationFrame(request);
        request = 0;
        for (const section of sections.keys()) {
          section.style.removeProperty('--section-entry');
          section.style.removeProperty('--section-exit');
        }
      } else {
        for (const section of sections.keys()) pending.add(section);
        schedule();
      }
    }

    const mutations = new MutationObserver(collect);
    mutations.observe(shell, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-editorial-reveal', 'data-editorial-exit'] });
    const resize = new ResizeObserver(schedule);
    resize.observe(shell);
    collect();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    reduced.addEventListener('change', motionChanged);
    return () => {
      resize.disconnect();
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      reduced.removeEventListener('change', motionChanged);
      cancelAnimationFrame(request);
    };
  }, []);

  return <span ref={marker} hidden />;
}
