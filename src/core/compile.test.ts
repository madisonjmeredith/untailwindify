import { describe, expect, it } from 'vitest';
import { loadCompiler, loadDesignSystem } from './compile.ts';

/**
 * These tests are the load-bearing assumption of the whole tool: that Tailwind's
 * engine runs with no filesystem and no Node shims, and that the shape of its
 * `__unstable__` API is what we think it is. Tailwind is pinned to an exact
 * version precisely so that these fail loudly on an upgrade.
 */
describe('the Tailwind engine', () => {
  it('loads with stylesheets resolved from memory', async () => {
    const ds = await loadDesignSystem();

    // `flex` parses to more than one candidate (the `display` static and the
    // `flex` functional root), so recognition is "at least one", never exactly one.
    expect(ds.parseCandidate('flex').length).toBeGreaterThan(0);
    expect(ds.parseCandidate('definitely-not-a-utility')).toHaveLength(0);
  });

  it('loads the theme, not just the JS-registered utilities', async () => {
    const ds = await loadDesignSystem();

    // Utilities are registered in JS and resolve even with an empty theme, so
    // they cannot tell us whether the stylesheets loaded. A palette lookup can.
    expect(ds.theme.size).toBeGreaterThan(0);
    expect(ds.resolveThemeValue('--color-red-500')).toContain('oklch');
  });

  it('returns one AST per candidate, in order', async () => {
    const ds = await loadDesignSystem();
    const asts = ds.candidatesToAst(['flex', 'p-4', 'not-a-utility']);

    expect(asts).toHaveLength(3);
    // Unrecognized candidates come back as an empty array here, but as `null`
    // from `candidatesToCss`. Both are load-bearing for our recognition check.
    expect(asts[2]).toEqual([]);
    expect(ds.candidatesToCss(['not-a-utility'])).toEqual([null]);

    expect(asts[0]![0]).toMatchObject({ kind: 'rule', selector: '.flex' });
  });

  it('resolves arbitrary values, which a lookup table could never cover', async () => {
    const ds = await loadDesignSystem();
    const [css] = ds.candidatesToCss(['w-[137px]']);

    expect(css).toContain('137px');
  });

  it('keeps variants in the emitted selector and at-rules', async () => {
    const ds = await loadDesignSystem();
    const [hover, responsive] = ds.candidatesToCss(['hover:bg-red-500', 'md:flex']);

    expect(hover).toContain(':hover');
    expect(responsive).toContain('@media');
  });

  it('exposes canonical class ordering', async () => {
    const ds = await loadDesignSystem();
    const order = ds.getClassOrder(['p-4', 'flex']);

    expect(order).toHaveLength(2);
    expect(order.map(([name]) => name)).toEqual(['p-4', 'flex']);
  });

  it('compiles a full stylesheet for the reference preview', async () => {
    const compiler = await loadCompiler();
    const css = compiler.build(['flex', 'p-4']);

    expect(css).toContain('display: flex');
    expect(css).toContain('@layer');
  });
});
