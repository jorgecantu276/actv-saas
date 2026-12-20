import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load } from 'cheerio/slim';

const { entries } = JSON.parse(readFileSync(new URL('../../features/race-discovery/legacy-editorial-snapshot.json', import.meta.url), 'utf8'));

test('existing ACTV archive and About selectors retain galleries, photos, and quote CTA', () => {
  const about = load(entries['/nosotros/'].body, {}, false);
  const quote = about('a').filter((_, link) => /cotiza tu evento/i.test(about(link).text())).first();
  assert.match(quote.text().trim(), /Cotiza tu Evento Hoy/i);
  assert.match(quote.prev('p').text().trim(), /llevar tu evento/);
  assert(about('h2').length > 0);

  for (const path of ['/carrera-roadrunners-10k/', '/5k-10a-contas/',
    '/1er-expo-carreras-y-runners-matamoros-2026-active-tu-aliado-para-la-carrera-perfecta/']) {
    const $ = load(entries[path].body, {}, false);
    const links = $('.wp-gallery-link').map((_, link) => $(link).attr('href')).get();
    assert(links.some(link => link.startsWith('/cronicas/') && link.includes('/fotos')));
    assert($('img').length > 0);
    assert($('h2').length > 0);
  }
});

test('fixed Elementor calendar selectors traverse month, race, poster and text', () => {
  const $ = load('<div class="elementor-widget-heading"><h2>Calendario</h2></div>'
    + '<div class="elementor-widget-n-accordion"><details class="e-n-accordion-item"><summary>Enero</summary>'
    + '<section><div class="elementor-widget-heading"><h2>Primer Reto</h2></div>'
    + '<div class="elementor-widget-image"><a href="/wp-content/uploads/test.jpg">Flyer</a></div>'
    + '<div class="elementor-widget-text-editor"><img alt="🏃" src="/emoji/test.png">5K<br>Domingo</div></section>'
    + '</details></div>', {}, false);
  $('img[alt]').each((_, node) => {
    const img = $(node);
    if (img.attr('src')?.includes('/emoji/')) img.replaceWith($('<span/>').text(img.attr('alt') || ''));
  });
  $('br').replaceWith('\n');
  const accordion = $('.elementor-widget-n-accordion').first();
  assert.equal(accordion.prevAll('.elementor-widget-heading').first().find('h2').text(), 'Calendario');
  const month = accordion.find('details.e-n-accordion-item').first();
  assert.equal(month.find('summary').text(), 'Enero');
  const race = month.find('.elementor-widget-heading h2').first();
  const row = race.closest('.elementor-widget-heading').parent();
  assert.equal(race.text(), 'Primer Reto');
  assert.equal(row.find('.elementor-widget-image a').attr('href'), '/wp-content/uploads/test.jpg');
  assert.deepEqual(row.find('.elementor-widget-text-editor').text().split('\n'), ['🏃5K', 'Domingo']);
});

test('fixed Elementor and FooGallery selectors preserve metadata and photo traversal', () => {
  const $ = load('<article class="elementor-post"><h2 class="elementor-post__title"><a href="/test/">Carrera</a></h2>'
    + '<div class="elementor-post__meta-data"><span class="elementor-post-date">Fecha</span>Comentarios</div></article>'
    + '<div class="foogallery-container" id="foogallery-gallery-1"><figure><a class="fg-thumb" href="/wp-content/uploads/one.jpg">'
    + '<img alt="Participante" src="/wp-content/uploads/preview.jpg"></a><figcaption>Salida</figcaption></figure></div>'
    + '<div class="foogallery-noscript" data-gallery-id="1"><a class="fg-noscript-link" href="/wp-content/uploads/two.jpg">Más</a></div>', {}, false);
  const article = $('article.elementor-post').first();
  assert.equal(article.find('.elementor-post__title a').text(), 'Carrera');
  assert.equal(article.find('.elementor-post__meta-data').clone().children('.elementor-post-date').remove().end().text(), 'Comentarios');
  const thumb = $('.foogallery-container').find('a.fg-thumb').first();
  assert.equal(thumb.find('img').attr('alt'), 'Participante');
  assert.equal(thumb.closest('figure').find('figcaption, .fg-caption').text(), 'Salida');
  const fallback = $('.foogallery-noscript').filter((_, node) => $(node).attr('data-gallery-id') === '1').find('a.fg-noscript-link');
  assert.equal(fallback.attr('href'), '/wp-content/uploads/two.jpg');
});
