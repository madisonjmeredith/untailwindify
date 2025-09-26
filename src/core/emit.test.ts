import { describe, expect, it } from 'vitest';
import { untailwindify, type UntailwindifyOptions } from './index.ts';

async function cssFor(markup: string, options: UntailwindifyOptions = {}) {
  return (await untailwindify(markup, options)).css;
}

/** The declarations of the first rule, as `property: value` strings. */
function declarationsIn(css: string): string[] {
  const [, body = ''] = /\{([^{}]*)\}/.exec(css) ?? [];
  return body
    .split(';')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** The at-rule preludes in the order they appear. */
function atRulesIn(css: string): string[] {
  return [...css.matchAll(/^@\S+[^{]*/gm)].map((match) => match[0].trim());
}

describe('emitStylesheet', () => {
  it('merges every utility on an element into one rule', async () => {
    const css = await cssFor('<div class="flex items-center p-4"></div>');

    expect(css.match(/\{/g)).toHaveLength(1);
    expect(declarationsIn(css)).toEqual(['align-items: center', 'display: flex', 'padding: 1rem']);
  });

  it('resolves a shorthand and longhand to the value Tailwind would', async () => {
    expect(declarationsIn(await cssFor('<div class="p-4 px-2"></div>'))).toEqual([
      'padding: 1rem',
      'padding-inline: 0.5rem',
    ]);
  });

  it('is unaffected by the order classes are written in', async () => {
    const [a, b] = await Promise.all([
      cssFor('<div class="p-4 px-2"></div>'),
      cssFor('<div class="px-2 p-4"></div>'),
    ]);

    expect(a).toBe(b);
  });

  it('emits one rule for repeated components', async () => {
    const css = await cssFor(
      '<a class="flex p-4"></a><b class="flex p-4"></b><i class="flex p-4"></i>',
    );

    expect(css.match(/\{/g)).toHaveLength(1);
  });

  it('wraps responsive utilities in their media query', async () => {
    const css = await cssFor('<div class="flex md:grid"></div>');

    expect(css).toContain('@media (width >= 48rem)');
    expect(css).toContain('display: grid');
  });

  it('orders breakpoints as Tailwind does, not as the document does', async () => {
    // The wide breakpoint appears first in the markup. Emitting it first would
    // let the narrow one win at wide widths, inverting the second element.
    const css = await cssFor('<a class="lg:block"></a><b class="md:flex lg:grid"></b>');
    const rules = atRulesIn(css);

    expect(rules.indexOf('@media (width >= 48rem)')).toBeLessThan(
      rules.indexOf('@media (width >= 64rem)'),
    );
  });

  it('gathers rules that share a media query into one block', async () => {
    const css = await cssFor('<a class="md:flex"></a><b class="md:grid"></b>');

    expect(css.match(/@media \(width >= 48rem\)/g)).toHaveLength(1);
  });

  it('emits pseudo-class variants as their own rule', async () => {
    expect(await cssFor('<a class="underline hover:no-underline"></a>')).toMatch(
      /\.c-\w+:hover \{/,
    );
  });

  it('keeps Tailwind internals as variables while inlining theme values', async () => {
    const css = await cssFor('<div class="space-y-4"></div>');

    expect(css).toContain('var(--tw-space-y-reverse)');
    expect(css).not.toContain('var(--spacing)');
  });

  it('hoists @property declarations once, not per element', async () => {
    const css = await cssFor('<a class="space-y-4"></a><b class="space-y-8"></b>');

    expect(css.match(/@property --tw-space-y-reverse/g)).toHaveLength(1);
  });

  it('defines the keyframes an animation utility refers to', async () => {
    const css = await cssFor('<div class="animate-spin"></div>');

    expect(css).toContain('animation:');
    expect(css).toContain('@keyframes spin');
  });

  it('does not define keyframes nothing uses', async () => {
    expect(await cssFor('<div class="flex"></div>')).not.toContain('@keyframes');
  });

  it('retargets group markers at the renamed ancestor', async () => {
    const result = await untailwindify('<div class="group"><a class="group-hover:flex"></a></div>');
    const marker = /class="(c-\w+)"/.exec(result.markup)![1]!;

    expect(result.css).toContain(`:where(.${marker})`);
    expect(result.css).not.toContain(':where(.group)');
  });

  it('can keep theme variables instead of inlining them', async () => {
    expect(await cssFor('<div class="text-red-500"></div>', { inlineTheme: false })).toContain(
      'var(--color-red-500)',
    );
  });

  it('can preserve Tailwind declaration order instead of alphabetizing', async () => {
    const css = await cssFor('<div class="size-4"></div>', { alphabetize: false });

    expect(declarationsIn(css)).toEqual(['width: 1rem', 'height: 1rem']);
  });

  it('balances every brace it opens', async () => {
    const css = await cssFor(
      '<div class="group space-y-4 md:flex dark:bg-black"><a class="group-hover:underline before:content-[\'x\']"></a></div>',
    );

    expect(css.match(/\{/g)!.length).toBe(css.match(/\}/g)!.length);
  });
});

describe('untailwindify', () => {
  it('rewrites markup and reports what it did', async () => {
    const result = await untailwindify('<div class="flex p-4">hi</div>');

    expect(result.markup).toMatch(/^<div class="c-\w+">hi<\/div>$/);
    expect(result.stats).toMatchObject({ elements: 1, rules: 1 });
  });

  it('passes unrecognized classes through and reports them', async () => {
    const result = await untailwindify('<div class="js-toggle flex"></div>');

    expect(result.markup).toContain('js-toggle');
    expect(result.unknown).toEqual(['js-toggle']);
  });

  it('does not report markers as unrecognized', async () => {
    // `group` emits no CSS, but it is renamed and pointed at, so calling it
    // unrecognized would report a handled class as a failure.
    const result = await untailwindify('<div class="group"><a class="group-hover:flex"></a></div>');

    expect(result.unknown).toEqual([]);
  });

  it('reports attributes it declined to rewrite', async () => {
    const result = await untailwindify('<div className={clsx("flex")}></div>');

    expect(result.skipped[0]!.reason).toBe('dynamic-expression');
    expect(result.markup).toContain('clsx("flex")');
  });

  it('exposes the class each element received', async () => {
    const result = await untailwindify('<a class="flex"></a><b class="js-x"></b>');

    expect(result.elements[0]!.className).toMatch(/^c-/);
    expect(result.elements[1]!.className).toBeUndefined();
  });

  it('produces identical output when run twice', async () => {
    const source = '<div class="flex p-4"><a class="underline hover:no-underline">x</a></div>';
    const [first, second] = await Promise.all([untailwindify(source), untailwindify(source)]);

    expect(first.css).toBe(second.css);
    expect(first.markup).toBe(second.markup);
  });
});
