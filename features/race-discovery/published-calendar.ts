import { normalizeCalendarText, parsePublishedHtml, previousHeading, publishedText } from './editorial-dom';
import { connection } from 'next/server';
import { wordpressPaths, wordpressSite } from './wordpress-content';
import snapshot from './legacy-calendar-2026.json';

const localPosters = new Map(snapshot.months.flatMap(month => month.races.map(race => [race.sourcePoster, race.poster])));
const archived = { title: snapshot.title, months: snapshot.months, archived: true };

export async function loadPublishedCalendar() {
  // Keep the archive request-bound without disabling the explicit 15-minute data cache.
  await connection();
  const source = new URL(wordpressPaths.calendar, wordpressSite);
  const endpoint = new URL('/wp-json/wp/v2/pages', source);
  endpoint.search = new URLSearchParams({ slug: 'calendario', _fields: 'slug,content' }).toString();

  try {
    const response = await fetch(endpoint, { next: { revalidate: 900 }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) return archived;
    const pages: { slug: string; content?: { rendered: string; protected?: boolean } }[] = await response.json();
    const page = pages.find(item => item.slug === 'calendario');
    if (!page?.content?.rendered || page.content.protected) return archived;

    const document = parsePublishedHtml(page.content.rendered);
    normalizeCalendarText(document);
    const accordion = document.querySelector('.elementor-widget-n-accordion');
    const title = publishedText(previousHeading(accordion)).trim()
      || publishedText(document.querySelectorAll('h2').find(heading => publishedText(heading).includes('Calendario'))).trim();
    const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
    const months = (accordion?.querySelectorAll('details.e-n-accordion-item') ?? []).map(month => {
      const races = month.querySelectorAll('.elementor-widget-heading h2').map(heading => {
        const row = heading.closest('.elementor-widget-heading')?.parentNode;
        const poster = URL.parse(row?.querySelector('.elementor-widget-image a')?.getAttribute('href') ?? '', source);
        const lines = (row?.querySelectorAll('.elementor-widget-text-editor') ?? []).map(publishedText).join('').split('\n').map(normalize).filter(Boolean);
        return {
          name: normalize(publishedText(heading)),
          lines,
          poster: poster?.origin === source.origin && poster.pathname.startsWith('/wp-content/uploads/')
            ? localPosters.get(poster.pathname) ?? poster.href : null,
        };
      });

      return {
        name: normalize(publishedText(month.querySelector('summary'))),
        placeholder: normalize(publishedText(month.querySelector('h3'))),
        races,
      };
    });
    return title && months.length ? { title, months, archived: false } : archived;
  } catch {
    return archived;
  }
}
