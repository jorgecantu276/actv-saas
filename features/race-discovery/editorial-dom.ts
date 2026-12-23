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
  const pending = [node];
  const text: string[] = [];
  while (pending.length) {
    const current = pending.pop()!;
    if (current.nodeType === NodeType.TEXT_NODE) text.push(current.text);
    if (current.nodeType === NodeType.ELEMENT_NODE) {
      for (let index = current.childNodes.length - 1; index >= 0; index--) {
        pending.push(current.childNodes[index]);
      }
    }
  }
  return text.join('');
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
