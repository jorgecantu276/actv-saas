import 'server-only';
import { TextNode } from 'node-html-parser';
import { parsePublishedHtml, publishedText } from './editorial-dom';
import { connection } from 'next/server';
import sanitizeHtml from 'sanitize-html';
import { storyHref, storySlug, wordpressSite } from './wordpress-content';
import editorialSnapshot from './legacy-editorial-snapshot.json';
import calendarSnapshot from './legacy-calendar-2026.json';

const bundledRacePosters = new Map(calendarSnapshot.months.flatMap(month => month.races.map(race => [race.sourcePoster, race.poster])));
bundledRacePosters.set('/wp-content/uploads/2026/03/Carrera-5K-Bennigans-8va-Edicion.jpg', '/historico/flyers/2026/Carrera-5K-Bennigans-8va-Edicion.jpg');

type Collection = 'pages' | 'posts' | 'carreras';

type GalleryPhoto = { href: string; preview: string; alt: string; caption: string };
export type PublishedGallery = { id: string; original: string; photos: GalleryPhoto[] };

function publishedPhotoUrl(value: string | undefined, original: URL) {
  if (!value) return '';
  const url = URL.parse(value, original);
  return url?.origin === original.origin && url.protocol === 'https:'
    && url.pathname.startsWith('/wp-content/uploads/') ? url.href : '';
}

export type PublishedEditorial = {
  title: string;
  body: string;
  heading?: string;
  archivedOn?: string;
  comments: boolean;
  sections: { id: string; title: string }[];
  galleries: PublishedGallery[];
  results: { href: string; label: string }[];
};

function archivedEditorial(path: string, includeGalleryPhotos: boolean): PublishedEditorial | null {
  const article = (editorialSnapshot.entries as Record<string, PublishedEditorial>)[path];
  if (!article) return null;
  const original = editorialSnapshot.source + '/';
  const retained = wordpressSite + '/';
  const rewrite = (url: string) => url.replaceAll(original, retained);
  return {
    ...article,
    archivedOn: editorialSnapshot.captured_on,
    body: rewrite(article.body),
    galleries: includeGalleryPhotos ? article.galleries.map(gallery => ({
      ...gallery, original: rewrite(gallery.original),
      photos: gallery.photos.map(photo => ({ ...photo, href: rewrite(photo.href), preview: rewrite(photo.preview) })),
    })) : [],
  };
}

export async function loadEditorial(path: string, collection: Collection, includeGalleryPhotos = false): Promise<PublishedEditorial | null> {
  // Keep the archive request-bound without disabling the explicit 15-minute data cache.
  await connection();
  const fallback = () => archivedEditorial(path, includeGalleryPhotos);
  const original = new URL(path, wordpressSite);
  const slug = storySlug(original.pathname);
  const endpoint = new URL('/wp-json/wp/v2/' + collection, wordpressSite);
  endpoint.search = new URLSearchParams({
    slug,
    _fields: 'slug,title,content,comment_status',
  }).toString();

  try {
    const response = await fetch(endpoint, {
      next: { revalidate: 900 },
      signal: AbortSignal.timeout(3000),
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) return fallback();
    const items: {
      slug: string;
      title?: { rendered: string };
      content?: { rendered: string; protected?: boolean };
      comment_status?: string;
    }[] = await response.json();
    const item = items.find(entry => decodeURIComponent(entry.slug) === slug);
    if (!item || item.content?.protected) return null;
    if (!item.content?.rendered || !item.title?.rendered) return fallback();

    let document = parsePublishedHtml(item.content.rendered);
    let heading: string | undefined;

    if (collection === 'pages') {
      // Keep the authored Elementor widgets and use ACTV's own layout for them.
      const widgets = document.querySelectorAll('.elementor-widget-heading, .elementor-widget-text-editor, .elementor-widget-button');
      if (widgets.length) {
        const firstHeading = widgets.flatMap(widget => widget.querySelectorAll('h2'))[0];
        for (const lineBreak of firstHeading?.querySelectorAll('br') ?? []) lineBreak.replaceWith(new TextNode(' '));
        heading = publishedText(firstHeading).trim().replace(/\s+/g, ' ');
        firstHeading?.remove();
        document = parsePublishedHtml(widgets.map(widget => widget.innerHTML).join('\n'));
      }
    }

    for (const element of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (!publishedText(element).trim()) element.remove();
      else if (element.rawTagName === 'h1' || (collection === 'posts' && element.rawTagName === 'h3')) {
        const sectionHeading = parsePublishedHtml('<h2></h2>').firstElementChild!;
        sectionHeading.innerHTML = element.innerHTML;
        element.replaceWith(sectionHeading);
      }
    }

    const sections = collection === 'pages' ? document.querySelectorAll('h2').map((element, index) => {
      const id = element.getAttribute('id') || 'seccion-' + (index + 1);
      element.setAttribute('id', id);
      return { id, title: publishedText(element).trim() };
    }) : [];

    const galleries: PublishedGallery[] = [];
    document.querySelectorAll('.foogallery-container').forEach((gallery, index) => {
      const id = gallery.getAttribute('id') ?? '';
      const galleryId = /^foogallery-gallery-(\d+)$/.exec(id)?.[1];
      const thumbs = gallery.querySelectorAll('a.fg-thumb');
      const source = new URL(original);
      source.hash = id;
      const galleryRoute = collection === 'posts' && thumbs.length ? storyHref(path) + '/fotos?galeria=' + (index + 1) : source.href;

      if (includeGalleryPhotos) {
        // FooGallery puts the remaining pages in its non-script fallback.
        const rest = galleryId ? document.querySelectorAll('.foogallery-noscript').filter(fallback =>
          fallback.getAttribute('data-gallery-id') === galleryId).flatMap(fallback => fallback.querySelectorAll('a.fg-noscript-link')) : [];
        const photos = new Map<string, GalleryPhoto>();
        for (const link of [...thumbs, ...rest]) {
          const image = link.querySelector('img');
          const href = publishedPhotoUrl(link.getAttribute('href'), original);
          if (!href || photos.has(href)) continue;
          const preview = publishedPhotoUrl(image?.getAttribute('src'), original) || href;
          const caption = publishedText(link.closest('figure')?.querySelector('figcaption, .fg-caption')).trim()
            || [link.getAttribute('data-title'), link.getAttribute('data-description')].filter(Boolean).join(' · ');
          photos.set(href, { href, preview, alt: image?.getAttribute('alt')?.trim() ?? '', caption });
        }
        galleries.push({ id, original: source.href, photos: [...photos.values()] });
      }

      const preview = parsePublishedHtml('<div class="wp-gallery-preview"></div>').firstElementChild!;
      preview.setAttribute('id', id).append(...thumbs.slice(0, 3).map(thumb => thumb.clone()));
      const link = parsePublishedHtml('<a class="wp-gallery-link">Ver la galería completa</a>').firstElementChild!;
      link.setAttribute('href', galleryRoute);
      gallery.replaceWith(preview, link);
    });
    for (const element of document.querySelectorAll('.fg-paging-container, .fg-hidden')) element.remove();

    const body = sanitizeHtml(document.innerHTML, {
      allowedTags: ['p', 'div', 'h2', 'h3', 'h4', 'h5', 'h6', 'b', 'strong', 'em', 'i', 'u', 's',
        'br', 'hr', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'a', 'img', 'figure', 'figcaption',
        'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'sub', 'sup', 'span'],
      allowedAttributes: {
        a: ['href', 'class', 'aria-label'],
        div: ['class'],
        img: ['src', 'alt', 'width', 'height', 'loading', 'decoding'],
        ol: ['start', 'reversed'],
        li: ['value'],
        th: ['scope', 'colspan', 'rowspan'],
        td: ['colspan', 'rowspan'],
        '*': ['id'],
      },
      allowedClasses: { div: ['wp-gallery-preview'], a: ['wp-gallery-link'] },
      allowedSchemes: ['https', 'http', 'mailto', 'tel'],
      allowedSchemesByTag: { img: ['https'] },
      allowProtocolRelative: false,
      nonTextTags: ['script', 'style', 'textarea', 'option', 'form', 'iframe', 'noscript', 'svg'],
      transformTags: {
        a: (tagName, attribs) => {
          if (attribs.href && !attribs.href.startsWith('#') && !attribs.href.startsWith('/cronicas/')) {
            const url = URL.parse(attribs.href, original);
            if (url) attribs.href = url.href;
          }
          return { tagName, attribs };
        },
        img: (tagName, attribs) => {
          if (attribs.src) {
            const url = URL.parse(attribs.src, original);
            if (url) {
              const originalPath = url.pathname.replace(/-\d+x\d+(?=\.jpe?g$)/i, '');
              const bundled = collection === 'carreras' && url.origin === original.origin
                ? bundledRacePosters.get(originalPath) : undefined;
              attribs.src = bundled ?? url.href;
            }
          }
          return { tagName, attribs: { ...attribs, loading: 'lazy', decoding: 'async' } };
        },
      },
    });
    if (!body.trim() && !heading) return fallback();

    const results = new Map<string, { href: string; label: string }>();
    if (collection === 'posts') {
      const published = parsePublishedHtml(body);
      published.querySelectorAll('a[href]').forEach(anchor => {
        const url = URL.parse(anchor.getAttribute('href') ?? '', original);
        if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password
          || (url.hostname !== 'mitiempochip.com' && !url.hostname.endsWith('.mitiempochip.com'))
          || (url.pathname === '/' && !url.search && !url.hash)) return;

        const label = publishedText(anchor).trim() || 'Ver resultados en Mi Tiempo Chip';
        results.set(url.href, { href: url.href, label });
      });
    }

    return {
      title: publishedText(parsePublishedHtml(item.title.rendered)).trim(),
      heading,
      body,
      comments: item.comment_status === 'open',
      sections,
      galleries,
      results: [...results.values()],
    };
  } catch {
    return fallback();
  }
}
