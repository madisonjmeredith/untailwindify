import { describe, expect, it } from 'vitest';
import { sortDeclarations } from './order.ts';

/** Sort bare property names, which is all this module looks at. */
function order(...properties: string[]): string[] {
  return sortDeclarations(properties.map((property) => ({ property }))).map((d) => d.property);
}

describe('sortDeclarations', () => {
  it('sorts alphabetically', () => {
    expect(order('width', 'color')).toEqual(['color', 'width']);
  });

  it('puts custom properties first', () => {
    expect(order('color', '--tw-x')).toEqual(['--tw-x', 'color']);
  });

  it('keeps a prefix shorthand ahead of its longhands for free', () => {
    expect(order('padding-top', 'padding')).toEqual(['padding', 'padding-top']);
    expect(order('border-color', 'border')).toEqual(['border', 'border-color']);
  });

  it('hoists shorthands whose longhands sort earlier', () => {
    expect(order('bottom', 'inset')).toEqual(['inset', 'bottom']);
    expect(order('column-gap', 'gap')).toEqual(['gap', 'column-gap']);
    expect(order('align-items', 'place-items')).toEqual(['place-items', 'align-items']);
  });

  it('handles two irregular families at once', () => {
    // Hoisting one shorthand must not push another out of position: a
    // sort-then-repair pass moves `gap` behind its own cursor here and emits
    // `column-gap` first, which would silently drop the gap.
    const result = order('bottom', 'inset', 'column-gap', 'gap', 'padding-inline', 'padding');

    expect(result.indexOf('inset')).toBeLessThan(result.indexOf('bottom'));
    expect(result.indexOf('gap')).toBeLessThan(result.indexOf('column-gap'));
    expect(result.indexOf('padding')).toBeLessThan(result.indexOf('padding-inline'));
  });

  it('keeps every declaration it was given', () => {
    const properties = ['bottom', 'inset', 'gap', 'column-gap', 'row-gap', 'color', 'place-self'];

    expect(order(...properties).sort()).toEqual([...properties].sort());
  });

  it('is stable across equivalent inputs', () => {
    expect(order('inset', 'bottom')).toEqual(order('bottom', 'inset'));
  });

  it('leaves ordinary rules untouched', () => {
    expect(order('display', 'color', 'width')).toEqual(['color', 'display', 'width']);
  });
});
