import { describe, expect, it } from 'vitest';
import { scan } from './scan.ts';

/** The class values scan found, in source order. */
function values(source: string) {
  return scan(source).spans.map((span) => span.value);
}

describe('scan', () => {
  it('finds double- and single-quoted HTML class attributes', () => {
    expect(values(`<div class="flex p-4"><p class='text-sm'>hi</p></div>`)).toEqual([
      'flex p-4',
      'text-sm',
    ]);
  });

  it('finds JSX className in strings, braces, and template literals', () => {
    const source = [
      '<div className="flex" />',
      "<div className={'p-4'} />",
      '<div className={`gap-2`} />',
      '<div className = "mt-1" />',
    ].join('\n');

    expect(values(source)).toEqual(['flex', 'p-4', 'gap-2', 'mt-1']);
  });

  it('does not match attributes that merely end in class', () => {
    expect(values('<div data-class="x" myClassName="y" class="flex" />')).toEqual(['flex']);
  });

  it('handles an empty class value', () => {
    expect(values('<div class=""></div>')).toEqual(['']);
  });

  it('records offsets that point at the value itself', () => {
    const source = '<div class="flex">';
    const [span] = scan(source).spans;

    expect(source.slice(span!.start, span!.end)).toBe('flex');
  });

  it('splits the value into tokens', () => {
    const [span] = scan('<div class="  flex   p-4\n  text-sm ">').spans;

    expect(span!.tokens).toEqual(['flex', 'p-4', 'text-sm']);
    expect(scan('<div class="   ">').spans[0]!.tokens).toEqual([]);
  });
});

describe('scan, on values it will not rewrite', () => {
  it('leaves a helper call untouched and reports it', () => {
    const source = '<div className={clsx("flex", open && "hidden")} />';
    const result = scan(source);

    expect(result.spans).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]!.reason).toBe('dynamic-expression');
  });

  it('treats an interpolated template literal as dynamic', () => {
    const result = scan('<div className={`flex ${extra}`} />');

    expect(result.spans).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
  });

  it('reports a range covering the whole attribute', () => {
    const source = '<div className={clsx("a", b)} />';
    const [skip] = scan(source).skipped;

    expect(source.slice(skip!.start, skip!.end)).toBe('className={clsx("a", b)}');
  });

  it('does not mistake markup quoted inside an expression for an attribute', () => {
    const source = `<div className={cn('class="flex"')} />`;
    const result = scan(source);

    expect(result.spans).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
  });

  it('keeps scanning after a dynamic attribute', () => {
    const result = scan('<a className={cn(x)} /><b class="flex" />');

    expect(result.skipped).toHaveLength(1);
    expect(result.spans.map((s) => s.value)).toEqual(['flex']);
  });

  it('spans nested braces whole', () => {
    const source = '<div className={cn({ a: 1 })} /><b class="flex" />';
    const result = scan(source);

    expect(source.slice(result.skipped[0]!.start, result.skipped[0]!.end)).toBe(
      'className={cn({ a: 1 })}',
    );
    expect(result.spans.map((s) => s.value)).toEqual(['flex']);
  });
});
