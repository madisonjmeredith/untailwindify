import { beforeAll, describe, expect, it } from 'vitest';
import { applyCompat, splitVariants } from './compat-v3.ts';
import { loadDesignSystem, type DesignSystem } from './compile.ts';
import { untailwindify } from './index.ts';
import { scan } from './scan.ts';

let ds: DesignSystem;

beforeAll(async () => {
  ds = await loadDesignSystem();
});

/** The tokens each element ends up with, after compatibility rewriting. */
function compat(markup: string) {
  const result = applyCompat(ds, scan(markup).spans);
  return { tokens: result.spans.map((span) => span.tokens), renames: result.renames };
}

describe('splitVariants', () => {
  it('separates variants from the utility', () => {
    expect(splitVariants('md:hover:bg-red-500')).toEqual({
      variants: 'md:hover:',
      base: 'bg-red-500',
    });
    expect(splitVariants('flex')).toEqual({ variants: '', base: 'flex' });
  });

  it('ignores colons inside arbitrary values and variants', () => {
    expect(splitVariants('[&:hover]:flex').base).toBe('flex');
    expect(splitVariants('bg-[url(a:b)]').base).toBe('bg-[url(a:b)]');
    expect(splitVariants('md:bg-[url(a:b)]')).toEqual({
      variants: 'md:',
      base: 'bg-[url(a:b)]',
    });
  });
});

describe('applyCompat', () => {
  it('folds a v3 opacity class into the color it modified', () => {
    const { tokens, renames } = compat('<div class="bg-black bg-opacity-50"></div>');

    expect(tokens[0]).toEqual(['bg-black/50']);
    expect(renames[0]).toEqual({ from: 'bg-black', to: 'bg-black/50', absorbed: 'bg-opacity-50' });
  });

  it('handles every opacity family', () => {
    const { tokens } = compat(
      '<div class="text-black text-opacity-50 border-red-500 border-opacity-25"></div>',
    );

    expect(tokens[0]).toEqual(['text-black/50', 'border-red-500/25']);
  });

  it('matches the color in the same variant context', () => {
    const { tokens } = compat('<div class="md:bg-black md:bg-opacity-50"></div>');

    expect(tokens[0]).toEqual(['md:bg-black/50']);
  });

  it('does not reach across variant contexts', () => {
    const { tokens } = compat('<div class="bg-black md:bg-opacity-50"></div>');

    expect(tokens[0]).toEqual(['bg-black', 'md:bg-opacity-50']);
  });

  it('leaves an opacity class with no color to attach to', () => {
    const { tokens, renames } = compat('<div class="bg-opacity-50"></div>');

    expect(tokens[0]).toEqual(['bg-opacity-50']);
    expect(renames).toEqual([]);
  });

  it('renames utilities v4 dropped', () => {
    const { tokens, renames } = compat('<div class="blur-0"></div>');

    expect(tokens[0]).toEqual(['blur-none']);
    expect(renames[0]).toMatchObject({ from: 'blur-0', to: 'blur-none' });
  });

  it('leaves v3 spellings v4 still understands alone', () => {
    // These resolve natively in v4.3, so rewriting them would change nothing.
    const { tokens, renames } = compat(
      '<div class="flex-shrink-0 overflow-ellipsis decoration-slice max-w-screen-md"></div>',
    );

    expect(tokens[0]).toEqual([
      'flex-shrink-0',
      'overflow-ellipsis',
      'decoration-slice',
      'max-w-screen-md',
    ]);
    expect(renames).toEqual([]);
  });

  it('never rewrites a class the engine already resolves', () => {
    const { renames } = compat('<div class="flex p-4 bg-black/50"></div>');

    expect(renames).toEqual([]);
  });

  it('keeps the original spans untouched', () => {
    const spans = scan('<div class="bg-black bg-opacity-50"></div>').spans;
    applyCompat(ds, spans);

    expect(spans[0]!.tokens).toEqual(['bg-black', 'bg-opacity-50']);
  });
});

describe('untailwindify, on v3 markup', () => {
  it('produces the same CSS as the v4 spelling would', async () => {
    const [legacy, modern] = await Promise.all([
      untailwindify('<div class="bg-black bg-opacity-50"></div>'),
      untailwindify('<div class="bg-black/50"></div>'),
    ]);

    expect(legacy.css).toBe(modern.css);
    expect(legacy.renames).toHaveLength(1);
  });

  it('reports nothing as unrecognized once the pair is merged', async () => {
    const result = await untailwindify('<div class="text-white text-opacity-75"></div>');

    expect(result.unknown).toEqual([]);
    expect(result.css).toContain('color-mix');
  });

  it('converts the legacy fixture without leaving opacity classes behind', async () => {
    const result = await untailwindify(
      '<span class="bg-black bg-opacity-50 text-white text-opacity-75">x</span>',
    );

    expect(result.markup).not.toContain('opacity');
    expect(result.unknown).toEqual([]);
  });
});
