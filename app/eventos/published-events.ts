import { load } from 'cheerio/slim';
import { connection } from 'next/server';
import { legacyStoryPaths } from '@/features/race-discovery/legacy-story-paths.mjs';
import { actvPhotography } from '../../features/race-discovery/race-photography';
import { additionalRaceArticles, legacyRaceCoverage, raceArchive, storyHref, storySlug, wordpressPaths, wordpressSite } from '../../features/race-discovery/wordpress-content';

// These publications have photo galleries in the original ACTV archive.
const galleryPaths = new Set<string>([
  legacyStoryPaths.contas, legacyStoryPaths.faconsa, legacyStoryPaths.yageo,
  legacyStoryPaths.norteno, legacyStoryPaths.rigo, legacyStoryPaths.expo,
  legacyStoryPaths.roadrunners, legacyStoryPaths.bennigans,
].map(storySlug));

const archivePhotos = [
  ...raceArchive,
  ...Object.values(legacyRaceCoverage).filter(story => story !== undefined),
  { path: legacyStoryPaths.expo, image: actvPhotography.expo.src, alt: actvPhotography.expo.alt },
];

function publishedImage(value: string | undefined, source: URL) {
  if (!value) return null;
  const url = URL.parse(value, source);
  return url?.origin === source.origin && url.protocol === 'https:' &&
    !url.username && !url.password && url.pathname.startsWith('/wp-content/uploads/') ? url.href : null;
}

function publishedSources(srcSet: string | undefined, source: URL) {
  return (srcSet ?? '').split(',').flatMap(candidate => {
    const match = /^(.+?)\s+(\d+)w$/.exec(candidate.trim());
    const url = publishedImage(match?.[1], source);
    const width = Number(match?.[2]);
    if (!url || !Number.isInteger(width) || width < 1) return [];
    return [{ url, width }];
  }).sort((first, second) => first.width - second.width);
}

function archivedEvents() {
  return [...raceArchive, ...additionalRaceArticles]
    .sort((first, second) => second.date.localeCompare(first.date))
    .map(story => {
      const photo = archivePhotos.find(item => item.path === story.path);
      const href = storyHref(story.path);
      return {
        title: story.title,
        href,
        excerpt: '',
        category: '',
        date: new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(story.date + 'T12:00:00Z')),
        comments: '',
        readMore: 'Leer crónica',
        image: photo?.image ?? null,
        imageSet: undefined,
        alt: photo?.alt ?? '',
        galleryHref: galleryPaths.has(storySlug(story.path)) ? href + '/fotos' : null,
        resultsHref: href + '#resultados',
      };
    });
}

export async function loadPublishedEvents() {
  // Keep the archive request-bound without disabling the explicit 15-minute data cache.
  await connection();
  const source = new URL(wordpressPaths.archive, wordpressSite);
  try {
    const response = await fetch(source, { next: { revalidate: 900 }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) return archivedEvents();
    const $ = load(await response.text());
    const events = $('article.elementor-post').toArray().flatMap(element => {
      const article = $(element);
      const title = article.find('.elementor-post__title a').first();
      const destination = URL.parse(title.attr('href') ?? '', source);
      if (!destination || destination.origin !== source.origin || destination.pathname === source.pathname || !title.text().trim()) return [];
      const slug = storySlug(destination.pathname);
      const known = [...raceArchive, ...additionalRaceArticles].some(story => storySlug(story.path) === slug);
      const href = known ? storyHref(destination.pathname) : destination.href;
      const archivedPhoto = archivePhotos.find(story => storySlug(story.path) === slug);
      const image = article.find('.elementor-post__thumbnail img').first();
      const sources = publishedSources(image.attr('srcset') || image.attr('data-srcset'), source);
      const photo = sources.at(-1)?.url ?? publishedImage(image.attr('src') || image.attr('data-src'), source);
      return [{
        title: title.text().trim(),
        href,
        excerpt: article.find('.elementor-post__excerpt').text().trim(),
        category: article.find('.elementor-post__badge').text().trim(),
        date: article.find('.elementor-post-date').text().trim(),
        comments: article.find('.elementor-post__meta-data').clone().children('.elementor-post-date').remove().end().text().trim(),
        readMore: article.find('.elementor-post__read-more').text().trim(),
        image: archivedPhoto?.image ?? photo,
        imageSet: !archivedPhoto && sources.length ? sources.map(candidate => candidate.url + ' ' + candidate.width + 'w').join(', ') : undefined,
        alt: archivedPhoto?.alt ?? image.attr('alt') ?? '',
        galleryHref: galleryPaths.has(slug) && known ? href + '/fotos' : null,
        resultsHref: known ? href + '#resultados' : null,
      }];
    });
    return events.length ? events : archivedEvents();
  } catch {
    return archivedEvents();
  }
}
