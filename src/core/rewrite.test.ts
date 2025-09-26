import { describe, expect, it } from 'vitest';
import { rewrite } from './rewrite.ts';
import { scan } from './scan.ts';

/** A span literal, so these tests do not depend on scan finding anything. */
function at(start: number, end: number, value: string) {
  return { span: { start, end }, value };
}

describe('rewrite', () => {
  it('returns the source untouched when there is nothing to replace', () => {
    expect(rewrite('<div class="flex">', [])).toBe('<div class="flex">');
  });

  it('replaces a region and preserves everything around it', () => {
    const source = '<div class="flex p-4">';

    expect(rewrite(source, [at(12, 20, 'c-aaa')])).toBe('<div class="c-aaa">');
  });

  it('is unaffected by the order replacements are given in', () => {
    const source = '<a class="one" /><b class="two" />';
    const forward = [at(10, 13, 'first'), at(27, 30, 'second')];

    expect(rewrite(source, forward)).toBe('<a class="first" /><b class="second" />');
    expect(rewrite(source, [...forward].reverse())).toBe(rewrite(source, forward));
  });

  it('handles zero-length spans and empty replacement values', () => {
    expect(rewrite('<div class="">', [at(12, 12, 'c-1')])).toBe('<div class="c-1">');
    expect(rewrite('<div class="flex">', [at(12, 16, '')])).toBe('<div class="">');
  });

  it('handles adjacent spans with no gap between them', () => {
    expect(rewrite('abcd', [at(1, 2, 'X'), at(2, 3, 'Y')])).toBe('aXYd');
  });

  it('copies each source byte once across many replacements', () => {
    // The naive splice-per-replacement form is quadratic; this many spans over a
    // sizeable document is slow enough to notice if that form ever comes back.
    const chunk = '<div class="flex">text</div>\n';
    const source = chunk.repeat(4000);
    const spans = [];
    for (let i = 0; i < 4000; i++) {
      const base = i * chunk.length;
      spans.push(at(base + 12, base + 16, 'c-1'));
    }

    const result = rewrite(source, spans);

    expect(result).toBe('<div class="c-1">text</div>\n'.repeat(4000));
  });
});

describe('rewrite, driven by scan', () => {
  it('preserves comments, attributes, and formatting', () => {
    const source = `<div class="flex p-4">\n  <!-- keep me -->\n  <img class="size-10" src="a.jpg">\n</div>`;
    const spans = scan(source).spans;

    const result = rewrite(source, [
      { span: spans[0]!, value: 'c-aaa' },
      { span: spans[1]!, value: 'c-bbb' },
    ]);

    expect(result).toBe(
      `<div class="c-aaa">\n  <!-- keep me -->\n  <img class="c-bbb" src="a.jpg">\n</div>`,
    );
  });

  it('leaves JSX expressions and self-closing tags intact', () => {
    const source = '<Card className="p-4" onClick={() => set(!open)} {...rest} />';
    const spans = scan(source).spans;

    expect(rewrite(source, [{ span: spans[0]!, value: 'c-1' }])).toBe(
      '<Card className="c-1" onClick={() => set(!open)} {...rest} />',
    );
  });

  it('rewrites inside a JSX expression container, keeping the wrapper', () => {
    const source = "<div className={'p-4'} />";
    const spans = scan(source).spans;

    expect(rewrite(source, [{ span: spans[0]!, value: 'c-1' }])).toBe("<div className={'c-1'} />");
  });
});
