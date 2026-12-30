import { legacyStoryPaths } from './legacy-story-paths.mjs';

export const timingIndex = 'https://www.mitiempochip.com/';

// Use the timing partner's edition pages instead of the rotating home page.
const timingPage = (id: string) => timingIndex + 'index.php?view=article&id=' + id + '&catid=2';

export const coverage: Partial<Record<string, { photos: boolean; results: string }>> = {
  [legacyStoryPaths.contas]: { photos: true, results: timingPage('44:contadores2026') },
  [legacyStoryPaths.faconsa]: { photos: true, results: timingPage('41:reynosa05162026') },
  [legacyStoryPaths.yageo]: { photos: true, results: timingPage('40:kemet-2026') },
  [legacyStoryPaths.norteno]: { photos: true, results: timingPage('35:cts-04-18-26') },
  // ACTV lists April 3, the timing provider lists April 1. Keep the index until confirmed.
  [legacyStoryPaths.atletaPlayero]: { photos: false, results: timingIndex },
  [legacyStoryPaths.rigo]: { photos: true, results: timingPage('33:rigo03-2026') },
  [legacyStoryPaths.roadrunners]: { photos: true, results: timingPage('32:roadrunners-03-23-26') },
  [legacyStoryPaths.bennigans]: { photos: true, results: timingPage('31:bennigans-5k-8va-edicion') },
};

export function raceResults(path: string) {
  return coverage[path]?.results ?? timingIndex;
}

export function resultsLabel(href: string) {
  return href === timingIndex ? 'Buscar en Mi Tiempo Chip' : 'Ver tiempos';
}
