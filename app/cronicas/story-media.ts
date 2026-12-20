import { load } from 'cheerio/slim';
import { legacyStoryPaths } from '@/features/race-discovery/legacy-story-paths.mjs';
import { actvPhotography, type EditorialPhoto } from '../../features/race-discovery/race-photography';
import { raceArchive, wordpressSite } from '../../features/race-discovery/wordpress-content';

export function storyPhoto(path: string): EditorialPhoto {
  const race = raceArchive.find(item => item.path === path);
  if (race) return { src: race.image, alt: race.alt, caption: race.title + ' · Archivo ACTV' };
  if (path === legacyStoryPaths.norteno) return actvPhotography.norteno;
  if (path === legacyStoryPaths.atletaPlayero) return actvPhotography.beachRun;
  if (path === legacyStoryPaths.expo) return actvPhotography.expo;
  return actvPhotography.runners;
}

export function publishedStoryMedia(body: string, caption: string) {
  const $ = load(body, {}, false);
  const galleryLinks = $('.wp-gallery-link').map((_, link) => $(link).attr('href') || '').get().filter(href => href.startsWith('/cronicas/'));
  const photos = $('img').map((_, image) => {
    const element = $(image);
    const url = URL.parse(element.closest('a').attr('href') || element.attr('src') || '', wordpressSite);
    if (!url || url.origin !== new URL(wordpressSite).origin || !url.pathname.startsWith('/wp-content/uploads/')) return null;
    return { src: url.href, alt: element.attr('alt') || 'Fotografía de ' + caption, caption: caption + ' · Archivo ACTV' };
  }).get().filter((photo): photo is EditorialPhoto => photo !== null);
  const chapters: string[] = [];
  let current = '';
  for (const node of $.root().contents().toArray()) {
    if (node.type === 'tag' && node.name === 'h2' && current.trim()) { chapters.push(current); current = ''; }
    current += $.html(node);
  }
  if (current.trim()) chapters.push(current);
  return { galleryLinks, photos, chapters };
}
