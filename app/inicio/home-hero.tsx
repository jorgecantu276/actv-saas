'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import Link from '@/components/RouteLink';
import { ArrowRight, ChevronsDown } from 'lucide-react';
import { PhotoRotationControls, PhotoRotationLayers, usePhotoRotation, type RotationPhoto } from '../_pagos/photo-rotation';
import { actvPhotography } from '../_pagos/race-photography';
import styles from './home.module.css';

type Story = { title: string; photo: RotationPhoto; href: string; label: string };

const homeSlide = {
  title: 'Tu carrera comienza aquí',
  photo: { ...actvPhotography.runners, position: '60% 55%' },
  href: '/carreras',
  label: 'Ver calendario',
};

const scrollProgress = (value: number) => Math.min(1, Math.max(0, value));

export function HomeHero({ stories }: { stories: readonly Story[] }) {
  const slides = [homeSlide, ...stories];
  const region = useRef<HTMLElement>(null);
  const rotation = usePhotoRotation(region, slides.map(slide => slide.title), 'actv-home-slide');
  const { selected } = rotation;
  const current = slides[selected];

  useEffect(() => {
    if (!region.current) return;
    const hero = region.current;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let request = 0;

    function renderScroll() {
      request = 0;
      if (reduced.matches) {
        hero.style.removeProperty('--hero-scroll');
        return;
      }
      const viewport = window.innerHeight;
      const bounds = hero.getBoundingClientRect();
      const masthead = hero.closest('[data-actv-compact]')?.querySelector('[data-compact-masthead]');
      const exit = scrollProgress(((masthead?.getBoundingClientRect().height ?? 0) - bounds.top) / (viewport * .34));
      hero.style.setProperty('--hero-scroll', String(exit));
    }

    function scheduleScroll() {
      if (!request) request = requestAnimationFrame(renderScroll);
    }

    renderScroll();
    window.addEventListener('scroll', scheduleScroll, { passive: true });
    window.addEventListener('resize', scheduleScroll);
    reduced.addEventListener('change', scheduleScroll);
    return () => {
      window.removeEventListener('scroll', scheduleScroll);
      window.removeEventListener('resize', scheduleScroll);
      reduced.removeEventListener('change', scheduleScroll);
      cancelAnimationFrame(request);
      hero.style.removeProperty('--hero-scroll');
    };
  }, [region]);

  function scrollToEvents(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const heading = document.getElementById('home-schedule');
    const schedule = heading?.closest('section');
    if (!heading || !schedule) return;
    event.preventDefault();
    const hash = event.currentTarget.hash;
    if (location.hash !== hash) history.pushState(null, '', hash);
    heading.focus({ preventScroll: true });
    schedule.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  return (
    <section ref={region} className={styles.hero} aria-label="Destacados de ACTV" aria-roledescription="carrusel" onFocus={rotation.onFocus}>
      <div className={styles.heroFrame}>
        <div id={rotation.id} className={styles.heroCanvas}>
          <PhotoRotationLayers photos={slides.map(slide => slide.photo)} selected={selected} mounted={rotation.mounted} warmAdjacent={rotation.warmAdjacent} sizes="100vw" className={styles.heroMedia} decorative />
          <div key={selected} className={styles.heroCopy}>
            <h1 className={selected ? 'sr-only' : undefined}>Tu carrera<br /> comienza aquí</h1>
            {selected > 0 && <h2>{current.title}</h2>}
            <Link data-actv-command="primary" href={current.href}>{current.label} <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
          <div className={styles.controls} aria-label="Controles del carrusel">
            <PhotoRotationControls rotation={rotation} />
            <a href="#home-schedule" onClick={scrollToEvents}><ChevronsDown size={21} aria-hidden="true" /> Próximos eventos</a>
          </div>
        </div>
      </div>
    </section>
  );
}
