import { load } from 'cheerio/slim';
import { connection } from 'next/server';
import { wordpressPaths, wordpressSite } from '../inicio/wordpress-content';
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

    const $ = load(page.content.rendered, {}, false);
    $('img[alt]').each((_, element) => {
      const image = $(element);
      const alt = image.attr('alt');
      if (image.attr('src')?.includes('/emoji/') && alt) image.replaceWith($('<span/>').text(alt));
    });
    $('br').replaceWith('\n');
    const accordion = $('.elementor-widget-n-accordion').first();
    const title = accordion.prevAll('.elementor-widget-heading').first().find('h2').text().trim()
      || $('h2').filter((_, heading) => $(heading).text().includes('Calendario')).first().text().trim();
    const normalize = (text: string) => text.trim().replace(/\s+/g, ' ');
    const months = accordion.find('details.e-n-accordion-item').map((_, element) => {
      const month = $(element);
      const races = month.find('.elementor-widget-heading h2').map((_, heading) => {
        const row = $(heading).closest('.elementor-widget-heading').parent();
        const poster = URL.parse(row.find('.elementor-widget-image a').attr('href') ?? '', source);
        const lines = row.find('.elementor-widget-text-editor').text().split('\n').map(normalize).filter(Boolean);
        return {
          name: normalize($(heading).text()),
          lines,
          poster: poster?.origin === source.origin && poster.pathname.startsWith('/wp-content/uploads/')
            ? localPosters.get(poster.pathname) ?? poster.href : null,
        };
      }).get();

      return {
        name: normalize(month.find('summary').first().text()),
        placeholder: normalize(month.find('h3').first().text()),
        races,
      };
    }).get();
    return title && months.length ? { title, months, archived: false } : archived;
  } catch {
    return archived;
  }
}
