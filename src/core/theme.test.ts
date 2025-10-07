import { beforeAll, describe, expect, it } from 'vitest';
import { loadDesignSystem, type DesignSystem } from './compile.ts';
import { foldCalc, inlineThemeVars } from './theme.ts';

let ds: DesignSystem;

beforeAll(async () => {
  ds = await loadDesignSystem();
});

describe('inlineThemeVars', () => {
  it('substitutes theme values', () => {
    expect(inlineThemeVars('var(--color-red-500)', ds)).toBe('oklch(63.7% 0.237 25.331)');
  });

  it('leaves Tailwind internals as variables', () => {
    expect(inlineThemeVars('var(--tw-space-y-reverse)', ds)).toBe('var(--tw-space-y-reverse)');
  });

  it('substitutes inside a larger value and more than once', () => {
    const result = inlineThemeVars('1px solid var(--color-red-500) var(--color-black)', ds);

    expect(result).toContain('oklch(63.7% 0.237 25.331)');
    expect(result).not.toContain('var(--color-');
  });

  it('uses the fallback when a variable is unknown', () => {
    expect(inlineThemeVars('var(--nope, 3px)', ds)).toBe('3px');
  });

  it('leaves an unknown variable with no fallback alone', () => {
    expect(inlineThemeVars('var(--nope)', ds)).toBe('var(--nope)');
  });

  it('passes through values with no variables', () => {
    expect(inlineThemeVars('12px', ds)).toBe('12px');
  });
});

describe('foldCalc', () => {
  it('folds a multiplication by a plain number', () => {
    expect(foldCalc('calc(0.25rem * 4)')).toBe('1rem');
    expect(foldCalc('calc(4 * 0.25rem)')).toBe('1rem');
  });

  it('folds a division', () => {
    expect(foldCalc('calc(1rem / 2)')).toBe('0.5rem');
    expect(foldCalc('calc(50% / 2)')).toBe('25%');
  });

  it('folds when neither side carries a unit', () => {
    expect(foldCalc('calc(2 * 3)')).toBe('6');
  });

  it('leaves expressions it cannot safely reduce', () => {
    expect(foldCalc('calc(100% - 1rem)')).toBe('calc(100% - 1rem)');
    expect(foldCalc('calc(1rem * 2rem)')).toBe('calc(1rem * 2rem)');
    expect(foldCalc('calc(var(--x) * 4)')).toBe('calc(var(--x) * 4)');
    expect(foldCalc('calc(1 / 2 * 100%)')).toBe('calc(1 / 2 * 100%)');
    expect(foldCalc('calc(infinity * 1px)')).toBe('calc(infinity * 1px)');
  });

  it('leaves division by zero rather than emitting infinity', () => {
    expect(foldCalc('calc(1rem / 0)')).toBe('calc(1rem / 0)');
    expect(foldCalc('calc(0 / 0)')).toBe('calc(0 / 0)');
  });

  it('leaves a division that cannot be written out exactly', () => {
    // Tailwind's type scale is full of these: text-sm's line height is
    // calc(1.25 / 0.875). Rounding it moves every element that inherits it.
    expect(foldCalc('calc(1.25 / 0.875)')).toBe('calc(1.25 / 0.875)');
    expect(foldCalc('calc(1rem / 3)')).toBe('calc(1rem / 3)');
  });

  it('still folds a value that shortens exactly', () => {
    expect(foldCalc('calc(0.1 * 3)')).toBe('0.3');
  });
});
