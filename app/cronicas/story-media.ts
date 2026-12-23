import { NodeType } from 'node-html-parser';
import { parsePublishedHtml } from '../../features/race-discovery/editorial-dom';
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
  const document = parsePublishedHtml(body);
  const galleryLinks = document.querySelectorAll('.wp-gallery-link').map(link => link.getAttribute('href') || '').filter(href => href.startsWith('/cronicas/'));
  const photos = document.querySelectorAll('img').flatMap(image => {
    const url = URL.parse(image.closest('a')?.getAttribute('href') || image.getAttribute('src') || '', wordpressSite);
    if (!url || url.origin !== new URL(wordpressSite).origin || !url.pathname.startsWith('/wp-content/uploads/')) return [];
    return [{ src: url.href, alt: image.getAttribute('alt') || 'Fotografía de ' + caption, caption: caption + ' · Archivo ACTV' }];
  });
  const chapters: string[] = [];
  let current = '';
  for (const node of document.childNodes) {
    if (node.nodeType === NodeType.ELEMENT_NODE && node.rawTagName === 'h2' && current.trim()) { chapters.push(current); current = ''; }
    current += node.toString();
  }
  if (current.trim()) chapters.push(current);
  return { galleryLinks, photos, chapters };
}
