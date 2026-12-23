import { parse, NodeType, TextNode, type HTMLElement, type Node } from 'node-html-parser';

/** WordPress fragments can contain gallery markup in noscript elements. */
export function parsePublishedHtml(html: string) {
  return parse(html, {
    lowerCaseTagName: true,
    comment: true,
    blockTextElements: { script: true, style: true, textarea: true },
  });
}

/** Read authored text without adding implied line breaks or HTML comments. */
export function publishedText(node: Node | null | undefined): string {
  if (!node) return '';
  if (node.nodeType === NodeType.TEXT_NODE) return node.text;
  if (node.nodeType !== NodeType.ELEMENT_NODE) return '';
  return node.childNodes.map(publishedText).join('');
}

export function publishedTextIn(container: HTMLElement, selector: string) {
  return container.querySelectorAll(selector).map(publishedText).join('');
}

export function previousHeadingText(element: HTMLElement | null) {
  let previous = element?.previousElementSibling;
  while (previous && !previous.matches('.elementor-widget-heading')) previous = previous.previousElementSibling;
  return previous ? publishedTextIn(previous, 'h2') : '';
}

/** The legacy calendar represents emojis as images and information as lines. */
export function normalizeCalendarText(document: HTMLElement) {
  for (const image of document.querySelectorAll('img[alt]')) {
    const alt = image.getAttribute('alt');
    if (image.getAttribute('src')?.includes('/emoji/') && alt) {
      const span = parsePublishedHtml('<span></span>').firstElementChild!;
      span.textContent = alt;
      image.replaceWith(span);
    }
  }
  for (const lineBreak of document.querySelectorAll('br')) lineBreak.replaceWith(new TextNode('\n'));
}
