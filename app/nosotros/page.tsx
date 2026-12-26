import { Suspense } from 'react';
import Image from 'next/image';
import type { Metadata } from 'next';
import { editorialMetadata } from '@/features/race-discovery/public-discovery';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import { HTMLElement } from 'node-html-parser';
import { parsePublishedHtml, publishedText } from '../../features/race-discovery/editorial-dom';
import { PublicSite } from '../../shared/ui/public-site';
import { PublishedCopy } from '../../shared/ui/published-copy';
import { EditorialCover } from '../../shared/ui/editorial-cover';
import { PassageHeading, PassagePhoto } from '../../shared/ui/editorial-passage';
import { aboutPhotos, actvPhotography } from '../../features/race-discovery/race-photography';
import { loadEditorial, type PublishedEditorial } from '../../features/race-discovery/load-editorial';
import { wordpressPaths, wordpressSite } from '../../features/race-discovery/wordpress-content';
import layout from '../../shared/ui/public-site.module.css';
import { QuoteRequestForm } from './quote-request-form';
import styles from './about.module.css';

export const metadata: Metadata = editorialMetadata('/nosotros', 'Nosotros | ACTV', 'Conoce los servicios de ACTV para la organización de eventos deportivos.');

function splitHeadings(body: string, heading: 'h2' | 'h3') {
  const document = parsePublishedHtml(body);
  const sections: { id: string; title: string; html: string[] }[] = [];
  const intro: string[] = [];
  let content = intro;
  for (const node of document.childNodes) {
    if (node instanceof HTMLElement && node.rawTagName === heading) {
      const section = { id: node.getAttribute('id') || heading + '-' + (sections.length + 1), title: publishedText(node).trim(), html: [] };
      sections.push(section);
      content = section.html;
    } else {
      content.push(node.toString());
    }
  }
  return { intro: intro.join(''), sections: sections.map(section => ({ id: section.id, title: section.title, body: section.html.join('') })) };
}

function publishedAbout(article: PublishedEditorial) {
  const document = parsePublishedHtml(article.body);
  const quote = document.querySelectorAll('a').find(link => /cotiza tu evento/i.test(publishedText(link)));
  const previous = quote?.previousElementSibling;
  const preceding = previous?.matches('p') ? previous : null;
  const quoteTitle = publishedText(preceding).trim() || '¿Listo para llevar tu evento al siguiente nivel?';
  const quoteLabel = publishedText(quote).trim().match(/cotiza tu evento hoy/i)?.[0] || 'Cotiza tu Evento Hoy';
  if (quote && /^¿Listo para llevar tu evento/i.test(quoteTitle)) preceding?.remove();
  quote?.remove();
  return { ...splitHeadings(document.innerHTML, 'h2'), quoteTitle, quoteLabel };
}

function Copy({ article, body }: { article: PublishedEditorial; body: string }) {
  return body.trim() ? <PublishedCopy article={{ ...article, body }} /> : null;
}

async function loadAboutContent() {
  const article = await loadEditorial(wordpressPaths.services, 'pages');
  const content = article ? publishedAbout(article) : null;
  return { article, content };
}

type AboutContentPromise = ReturnType<typeof loadAboutContent>;

async function AboutCoverLabel({ content, field }: { content: AboutContentPromise; field: 'title' | 'heading' }) {
  const { article } = await content;
  return article?.[field] || (field === 'title' ? 'Nosotros' : 'Organización de eventos');
}

async function AboutCoverActions({ data }: { data: AboutContentPromise }) {
  const { content } = await data;
  return <>
    <a data-actv-command="primary" href="#cotizar">{content?.quoteLabel || 'Cotiza tu Evento Hoy'} <ArrowRight size={16} aria-hidden="true" /></a>
    {content?.sections[1] && <a className={layout.coverLink} href="#servicios-actv">Nuestros servicios <ArrowDown size={16} aria-hidden="true" /></a>}
  </>;
}

async function AboutContent({ data }: { data: AboutContentPromise }) {
  const { article, content } = await data;
  const [intro, services, ...otherSections] = content?.sections ?? [];
  const serviceGroups = services ? splitHeadings(services.body, 'h3') : null;

  return (
    <>
      <div className={styles.introBand}>
        <div className={layout.wrap}>
          <nav className={styles.aboutNav} aria-label="Explorar ACTV">
            <a className={layout.textLink} href="#quienes-somos">¿Quiénes somos?</a>
            {services && <a className={layout.textLink} href="#servicios-actv">Nuestros servicios</a>}
            <a className={layout.textLink} href="#cotizar">Cotizar</a>
          </nav>
          {!article && <div id="quienes-somos" className={styles.unavailable}><p>La publicación de Nosotros no está disponible en este momento.</p><a className={layout.textLink} href={wordpressSite + wordpressPaths.services}>Leer en el sitio original <ArrowUpRight size={16} aria-hidden="true" /></a></div>}
          {article && content && <section id="quienes-somos" className={styles.intro} data-editorial-reveal aria-label="Nosotros">
            <div className={styles.introCopy} data-editorial-enter>
              {intro && <h2 id={intro.id}>{intro.title}</h2>}
              <Copy article={article} body={content.intro + (intro?.body ?? '')} />
              {article.archivedOn && <p className={layout.note}>Publicación conservada del sitio original (18/12/2026).</p>}
            </div>
            <figure className={styles.introFigure}>
              <div className={styles.introPhoto}>
                <Image src={actvPhotography.roadRunners.src} alt={actvPhotography.roadRunners.alt} fill sizes="(max-width: 700px) 92vw, (max-width: 1450px) 48vw, 680px" />
              </div>
              <figcaption>{actvPhotography.roadRunners.caption}</figcaption>
            </figure>
          </section>}
        </div>
      </div>
      {article && services && serviceGroups && <section id="servicios-actv" className={styles.services} aria-labelledby={services.id}>
        <PassageHeading headingId={services.id} title={services.title}>
          <a href="#cotizar" className={layout.textLink}>Cotizar <ArrowDown size={16} aria-hidden="true" /></a>
        </PassageHeading>
        <PassagePhoto compact>
          <Image src={actvPhotography.norteno.src} alt={actvPhotography.norteno.alt} fill sizes="(max-width: 1450px) 92vw, 1340px" />
        </PassagePhoto>
        <div className={layout.wrap + ' ' + styles.serviceBody}>
          <nav className={styles.serviceNav} aria-label="Secciones de Nosotros">
            {intro && <a className={layout.textLink} href={'#' + intro.id}>¿Quiénes somos?</a>}
            <a className={layout.textLink} href={'#' + services.id}>Nuestros servicios</a>
            {otherSections.map(section => <a key={section.id} className={layout.textLink} href={'#' + section.id}>{section.title}</a>)}
          </nav>
          <Copy article={article} body={serviceGroups.intro} />
          {serviceGroups.sections.map(group => <article className={styles.serviceRow} key={group.id} data-editorial-reveal>
            <h3 data-editorial-enter>{group.title}</h3>
            <div data-editorial-enter><Copy article={article} body={group.body} /></div>
          </article>)}
          {otherSections.map(section => <section className={styles.serviceRow + ' ' + styles.moreSection} key={section.id} aria-labelledby={section.id} data-editorial-reveal>
            <h2 id={section.id} data-editorial-enter>{section.title}</h2>
            <div data-editorial-enter><Copy article={article} body={section.body} /></div>
          </section>)}
        </div>
      </section>}
      <section id="cotizar" className={styles.quoteSection} aria-labelledby="quote-form-title" data-editorial-reveal>
        <div className={layout.wrap + ' ' + styles.quoteLayout}>
          <header data-editorial-enter>
            <h2 id="quote-form-title">Solicita una cotización</h2>
            <p>{content?.quoteTitle || '¿Listo para llevar tu evento al siguiente nivel?'}</p>
            <p>Comparte los datos de tu evento y los servicios que necesitas.</p>
            <a className={layout.textLink} href={wordpressSite + wordpressPaths.services}>{article ? 'Ver publicación original' : 'Leer Nosotros en ACTV'} <ArrowUpRight size={16} aria-hidden="true" /></a>
          </header>
          <div id="solicitud-cotizacion"><QuoteRequestForm /></div>
        </div>
      </section>
    </>
  );
}

export default function AboutPage() {
  const data = loadAboutContent();
  return <PublicSite editorial compact active="/nosotros">
    <EditorialCover title={<Suspense fallback="Nosotros"><AboutCoverLabel content={data} field="title" /></Suspense>}
      eyebrow={<Suspense fallback="Organización de eventos"><AboutCoverLabel content={data} field="heading" /></Suspense>} photos={aboutPhotos}>
      <Suspense fallback={<a data-actv-command="primary" href="#cotizar">Cotiza tu Evento Hoy <ArrowRight size={16} aria-hidden="true" /></a>}>
        <AboutCoverActions data={data} />
      </Suspense>
    </EditorialCover>
    <Suspense fallback={<div id="cotizar" className={layout.wrap + ' ' + layout.loadingPanel} aria-busy="true"><p role="status" className={layout.note}>Consultando contenido publicado…</p></div>}>
      <AboutContent data={data} />
    </Suspense>
  </PublicSite>;
}
