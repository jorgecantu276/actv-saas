import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { HTMLElement } from 'node-html-parser';
import sanitizeHtml from 'sanitize-html';
import { normalizeCalendarText, parsePublishedHtml, previousHeadingText, publishedText } from '../../features/race-discovery/editorial-dom.ts';

const { entries } = JSON.parse(readFileSync(new URL('../../features/race-discovery/legacy-editorial-snapshot.json', import.meta.url), 'utf8'));

test('existing ACTV archive and About selectors retain galleries, photos, and quote CTA', () => {
  const about = parsePublishedHtml(entries['/nosotros/'].body);
  const quote = about.querySelectorAll('a').find(link => /cotiza tu evento/i.test(publishedText(link)));
  assert.match(publishedText(quote).trim(), /Cotiza tu Evento Hoy/i);
  assert.match(publishedText(quote.previousElementSibling).trim(), /llevar tu evento/);
  assert(quote.previousElementSibling.matches('p'));
  assert(about.querySelectorAll('h2').length > 0);

  for (const path of ['/carrera-roadrunners-10k/', '/5k-10a-contas/',
    '/1er-expo-carreras-y-runners-matamoros-2026-active-tu-aliado-para-la-carrera-perfecta/']) {
    const document = parsePublishedHtml(entries[path].body);
    const links = document.querySelectorAll('.wp-gallery-link').map(link => link.getAttribute('href'));
    assert(links.some(link => link.startsWith('/cronicas/') && link.includes('/fotos')));
    assert(document.querySelectorAll('img').length > 0);
    assert(document.querySelectorAll('h2').length > 0);
  }
});

test('fixed Elementor calendar selectors traverse month, race, poster and text', () => {
  const document = parsePublishedHtml('<div class="elementor-widget-heading"><h2>Calendario </h2><h2>ACTV</h2></div>'
    + '<div>Interleaved content</div>'
    + '<div class="elementor-widget-n-accordion"><details class="e-n-accordion-item"><summary>Enero</summary>'
    + '<section><div class="elementor-widget-heading"><h2>Primer Reto</h2></div>'
    + '<div class="elementor-widget-image"><a href="/wp-content/uploads/test.jpg">Flyer</a></div>'
    + '<div class="elementor-widget-text-editor"><img alt="🏃" src="/emoji/test.png">5K<br>Domingo</div></section>'
    + '</details></div>');
  normalizeCalendarText(document);
  const accordion = document.querySelector('.elementor-widget-n-accordion');
  assert.equal(previousHeadingText(accordion), 'Calendario ACTV');
  const month = accordion.querySelector('details.e-n-accordion-item');
  assert.equal(publishedText(month.querySelector('summary')), 'Enero');
  const race = month.querySelector('.elementor-widget-heading h2');
  const row = race.closest('.elementor-widget-heading').parentNode;
  assert.equal(publishedText(race), 'Primer Reto');
  assert.equal(row.querySelector('.elementor-widget-image a').getAttribute('href'), '/wp-content/uploads/test.jpg');
  assert.deepEqual(publishedText(row.querySelector('.elementor-widget-text-editor')).split('\n'), ['🏃5K', 'Domingo']);
});

test('fixed Elementor and FooGallery selectors preserve metadata and photo traversal', () => {
  const document = parsePublishedHtml('<article class="elementor-post"><h2 class="elementor-post__title"><a href="/test/">Carrera</a></h2>'
    + '<div class="elementor-post__meta-data"><span class="elementor-post-date">Fecha</span>Comentarios</div></article>'
    + '<div class="foogallery-container" id="foogallery-gallery-1"><figure><a class="fg-thumb" href="/wp-content/uploads/one.jpg">'
    + '<img alt="Participante" src="/wp-content/uploads/preview.jpg"></a><figcaption>Salida</figcaption></figure></div>'
    + '<noscript class="foogallery-noscript" data-gallery-id="1"><a class="fg-noscript-link" href="/wp-content/uploads/two.jpg">Más</a></noscript>');
  const article = document.querySelector('article.elementor-post');
  assert.equal(publishedText(article.querySelector('.elementor-post__title a')), 'Carrera');
  const metadata = article.querySelector('.elementor-post__meta-data');
  assert.equal(metadata.childNodes.filter(node => !(node instanceof HTMLElement && node.matches('.elementor-post-date'))).map(publishedText).join(''), 'Comentarios');
  const thumb = document.querySelector('.foogallery-container a.fg-thumb');
  assert.equal(thumb.querySelector('img').getAttribute('alt'), 'Participante');
  assert.equal(publishedText(thumb.closest('figure').querySelector('figcaption, .fg-caption')), 'Salida');
  const fallback = document.querySelectorAll('.foogallery-noscript').find(node => node.getAttribute('data-gallery-id') === '1');
  assert.equal(fallback.querySelector('a.fg-noscript-link').getAttribute('href'), '/wp-content/uploads/two.jpg');
});

test('editorial serialization preserves entities and unsafe attributes remain subject to sanitization', () => {
  const document = parsePublishedHtml('<h2>A &amp; B<br> &lt;Inicio&gt;</h2><img alt="&lt;img src=x&gt;" src="/emoji/test.png">'
    + '<a href="jav&#x61;script:alert(1)" onclick="alert(2)">Unsafe</a><script>alert(3)</script>');
  assert.equal(publishedText(document.querySelector('h2')), 'A & B <Inicio>');
  normalizeCalendarText(document);
  const safe = sanitizeHtml(document.innerHTML, { allowedTags: ['h2', 'span', 'a'], allowedAttributes: { a: ['href'] }, allowedSchemes: ['https'] });
  assert.match(safe, /&lt;img src=x&gt;/);
  assert.doesNotMatch(safe, /<img|javascript:|onclick|<script|alert\(3\)/i);
  assert.match(safe, /A &amp; B/);
});

test('editorial text traversal preserves order and handles deeply nested markup', () => {
  const depth = 12000;
  const document = parsePublishedHtml('Antes ' + '<div>'.repeat(depth) + 'A &amp; B'
    + '</div>'.repeat(depth) + '<!-- comentario --> Después');
  assert.equal(publishedText(document), 'Antes A & B Después');
});
