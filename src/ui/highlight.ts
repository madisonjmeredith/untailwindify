import { scan } from '../core/scan.ts';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>]/g, (char) => ESCAPES[char]!);
}

type Region = { start: number; end: number; kind: string };

/**
 * Escape `source`, wrapping each region in a span.
 *
 * The trailing newline keeps a `<pre>` from clipping its last line, and matters
 * doubly for the editor: the mirror and the textarea have to wrap identically or
 * the highlighting drifts away from the text it is highlighting.
 */
function paint(source: string, regions: Region[]): string {
  let html = '';
  let cursor = 0;

  for (const region of regions) {
    html += escapeHtml(source.slice(cursor, region.start));
    const text = escapeHtml(source.slice(region.start, region.end));
    html += `<span class="token token--${region.kind}">${text}</span>`;
    cursor = region.end;
  }

  return `${html + escapeHtml(source.slice(cursor))}\n`;
}

/**
 * Mark up the input so the classes about to be replaced stand out.
 *
 * This reuses the same scan the transform runs on, so what is highlighted is
 * exactly what will be rewritten -- including nothing at all inside a dynamic
 * `className`, which is the clearest way to show it was left alone.
 */
export function highlightInput(source: string): string {
  const { spans, skipped } = scan(source);

  return paint(
    source,
    [
      ...spans.map((span) => ({ start: span.start, end: span.end, kind: 'utility' })),
      ...skipped.map((span) => ({ start: span.start, end: span.end, kind: 'dynamic' })),
    ].sort((a, b) => a.start - b.start),
  );
}

/**
 * Mark up the output, emphasizing the generated names.
 *
 * The input renders its utilities in Tailwind's own color and the output renders
 * its class names in plain ink, so converting visibly drains the color out of
 * the markup.
 */
export function highlightOutput(markup: string): string {
  const regions = scan(markup).spans.map((span) => ({
    start: span.start,
    end: span.end,
    kind: 'generated',
  }));

  return paint(markup, regions);
}

/**
 * Highlight a stylesheet.
 *
 * Deliberately scoped to the shape this tool emits -- one declaration per line,
 * selectors at the start of a line -- rather than to CSS at large. Selectors are
 * matched before properties so that `a:hover {` is not read as a property.
 */
export function highlightCss(css: string): string {
  const painted = escapeHtml(css)
    .replace(/^(\s*)(@[\w-]+)/gm, '$1<span class="token token--at">$2</span>')
    .replace(
      /^(\s*)([^\s@][^{\n]*?)(\s*\{)$/gm,
      '$1<span class="token token--selector">$2</span>$3',
    )
    .replace(/^(\s*)([\w-]+)(:)/gm, '$1<span class="token token--property">$2</span>$3')
    .replace(/^(\s*)(\/\*.*?\*\/)/gm, '$1<span class="token token--comment">$2</span>');

  return `${painted}\n`;
}
