// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildDocument, compareTrees, splitReference } from './verify.ts';

/** Build a document in this window, so computed styles resolve. */
function render(css: string, markup: string): Document {
  const frame = document.createElement('iframe');
  document.body.append(frame);

  const inner = frame.contentDocument!;
  inner.open();
  inner.write(buildDocument(css, markup));
  inner.close();

  return inner;
}

describe('splitReference', () => {
  it('separates the utilities from the base beneath them', () => {
    const css = '@layer theme { :root { --x: 1 } }\n@layer utilities { .flex { display: flex } }';
    const { base, utilities } = splitReference(css);

    expect(base).toContain('--x: 1');
    expect(base).not.toContain('display: flex');
    expect(utilities).toContain('display: flex');
  });

  it('handles nested braces inside the utilities layer', () => {
    const css =
      '@layer base { a { color: red } }\n@layer utilities { @media screen { .a { top: 0 } } }\n.after { left: 0 }';
    const { base, utilities } = splitReference(css);

    expect(utilities).toContain('@media screen');
    expect(base).toContain('color: red');
    // Whatever follows the layer has to survive the split.
    expect(base).toContain('.after');
  });

  it('leaves a stylesheet with no utilities layer alone', () => {
    const { base, utilities } = splitReference('a { color: red }');

    expect(base).toBe('a { color: red }');
    expect(utilities).toBe('');
  });
});

describe('buildDocument', () => {
  it('puts the stylesheet in the head and the markup in the body', () => {
    const html = buildDocument('a { color: red }', '<p>hi</p>');

    expect(html).toContain('<style>a { color: red }</style>');
    expect(html).toContain('<body><p>hi</p></body>');
  });
});

describe('compareTrees', () => {
  it('reports no differences when both sides resolve the same', () => {
    const expected = render('.a { color: rgb(255, 0, 0) }', '<p class="a">x</p>');
    const actual = render('.b { color: rgb(255, 0, 0) }', '<p class="b">x</p>');

    const result = compareTrees(expected, actual);

    expect(result.checked).toBe(1);
    expect(result.mismatches).toEqual([]);
  });

  it('reports the property that differs', () => {
    const expected = render('.a { color: rgb(255, 0, 0) }', '<p class="a">x</p>');
    const actual = render('.b { color: rgb(0, 0, 255) }', '<p class="b">x</p>');

    const [mismatch] = compareTrees(expected, actual).mismatches;

    expect(mismatch).toMatchObject({ property: 'color' });
    expect(mismatch!.expected).not.toBe(mismatch!.actual);
  });

  it('names where the difference is', () => {
    const expected = render(
      '.a { color: rgb(255, 0, 0) }',
      '<div><p>x</p><p class="a">y</p></div>',
    );
    const actual = render('.a { color: rgb(0, 0, 255) }', '<div><p>x</p><p class="a">y</p></div>');

    const [mismatch] = compareTrees(expected, actual).mismatches;

    expect(mismatch!.path).toBe('div > p:nth-child(2)');
  });

  it('compares nested elements, not just the top level', () => {
    const expected = render('', '<div><span><b>x</b></span></div>');

    expect(compareTrees(expected, expected).checked).toBe(3);
  });

  it('stops collecting once there are plenty of differences', () => {
    const expected = render('p { color: rgb(255, 0, 0) }', '<p>x</p>');
    const actual = render('p { color: rgb(0, 0, 255); display: inline }', '<p>x</p>');

    expect(compareTrees(expected, actual, 1).mismatches).toHaveLength(1);
  });
});
