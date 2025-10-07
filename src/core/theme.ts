import type { DesignSystem } from './compile.ts';

/**
 * Tailwind's own bookkeeping variables. These hold state that other declarations
 * read at runtime -- a reversed flex direction, a ring offset, whether a
 * gradient stop is set -- so they have to stay variables backed by `@property`.
 * Only the theme's static values are worth substituting.
 */
const INTERNAL = '--tw-';

/**
 * Replace `var(--theme-value)` with the value it resolves to.
 *
 * The generated stylesheet is meant to stand alone. Left as variables, it would
 * only work alongside a `:root` block full of Tailwind's palette -- which is the
 * dependency the tool exists to remove. Inlining turns
 * `color: var(--color-slate-900)` into an ordinary color and lets the theme
 * block drop out entirely.
 */
export function inlineThemeVars(value: string, ds: DesignSystem, depth = 0): string {
  // A resolved value can itself reference a variable, so this runs to a fixed
  // point. The cap only guards against a theme that refers back to itself.
  if (depth > 4 || !value.includes('var(')) return value;

  let result = '';
  let cursor = 0;

  for (const call of varCalls(value)) {
    const { name, fallback } = splitArguments(call.args);
    const resolved = name.startsWith(INTERNAL) ? undefined : ds.resolveThemeValue(name);
    const replacement = resolved ?? fallback;

    result += value.slice(cursor, call.start) + (replacement ?? value.slice(call.start, call.end));
    cursor = call.end;
  }

  const substituted = result + value.slice(cursor);

  return substituted === value ? value : inlineThemeVars(substituted, ds, depth + 1);
}

/** Locate each `var(...)` call, matching parentheses so nesting is handled. */
function* varCalls(value: string): Generator<{ start: number; end: number; args: string }> {
  const pattern = /\bvar\(/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(value)) !== null) {
    const open = match.index + match[0].length - 1;
    const close = matchParen(value, open);
    if (close === -1) return;

    yield { start: match.index, end: close + 1, args: value.slice(open + 1, close) };
    pattern.lastIndex = close + 1;
  }
}

function matchParen(value: string, open: number): number {
  let depth = 0;

  for (let index = open; index < value.length; index++) {
    if (value[index] === '(') depth++;
    else if (value[index] === ')' && --depth === 0) return index;
  }

  return -1;
}

/** Split `--name, fallback` at the first top-level comma. */
function splitArguments(args: string): { name: string; fallback?: string } {
  let depth = 0;

  for (let index = 0; index < args.length; index++) {
    if (args[index] === '(') depth++;
    else if (args[index] === ')') depth--;
    else if (args[index] === ',' && depth === 0) {
      return { name: args.slice(0, index).trim(), fallback: args.slice(index + 1).trim() };
    }
  }

  return { name: args.trim() };
}

const NUMBER = /^(-?(?:\d*\.\d+|\d+))([a-z%]*)$/i;

/**
 * Reduce `calc(0.25rem * 4)` to `1rem`.
 *
 * Tailwind builds its spacing scale by multiplying a base variable, so once that
 * variable is inlined nearly every size in the output is a calc of two literals.
 * Only a single multiplication or division of a plain number is folded; anything
 * with more structure is left exactly as it was.
 */
export function foldCalc(value: string): string {
  return value.replace(/calc\(([^()]*)\)/g, (whole, expression: string) => {
    const parts = /^\s*(\S+)\s*([*/])\s*(\S+)\s*$/.exec(expression);
    if (!parts) return whole;

    const left = NUMBER.exec(parts[1]!);
    const right = NUMBER.exec(parts[3]!);
    if (!left || !right) return whole;

    // At most one side may carry a unit, and division cannot take one on the right.
    if (left[2] && right[2]) return whole;
    if (parts[2] === '/' && right[2]) return whole;

    const a = Number(left[1]);
    const b = Number(right[1]);

    // Division by zero falls out here as Infinity or NaN.
    const result = parts[2] === '*' ? a * b : a / b;
    if (!Number.isFinite(result)) return whole;

    const printed = round(result);

    // Only fold where the shorter form is the same number to well beyond any
    // precision a browser could act on. Tailwind's type scale divides to
    // non-terminating values -- text-sm's line height is calc(1.25 / 0.875) --
    // and rounding one of those moves every element that inherits it by a
    // fraction of a pixel. Leaving the expression costs nothing; the browser
    // computes it exactly.
    if (!sameNumber(Number(printed), result)) return whole;

    return `${printed}${left[2] || right[2]}`;
  });
}

/** Trim floating-point noise, e.g. the 0.30000000000000004 of 0.1 * 3. */
function round(value: number): string {
  return String(Number(value.toFixed(6)));
}

/**
 * Equal to within a relative 1e-12 -- far tighter than any layout can resolve,
 * far looser than the 1e-16 wobble of binary floating point.
 */
function sameNumber(a: number, b: number): boolean {
  if (a === b) return true;

  return Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 1e-12;
}
