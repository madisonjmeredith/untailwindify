/** A class attribute we can rewrite, located by offset in the original source. */
export type ClassSpan = {
  /** Offset of the first character of the class value. */
  start: number;
  /** Offset just past the last character of the class value. */
  end: number;
  /** The raw class value, exactly as written. */
  value: string;
  /** The individual class names in `value`, in source order. */
  tokens: string[];
};

/** A class attribute we found but deliberately left alone. */
export type SkippedSpan = {
  /** Offset of the attribute name. */
  start: number;
  /** Offset just past the attribute value. */
  end: number;
  reason: 'dynamic-expression';
};

export type ScanResult = {
  spans: ClassSpan[];
  skipped: SkippedSpan[];
};

/**
 * `class` and `className` as an attribute name rather than a substring: the
 * lookbehind rejects `data-class=` and `myClassName=` without capturing, so
 * every offset below is read directly off the match instead of being derived.
 */
const ATTRIBUTE = /(?<![\w$-])class(?:Name)?\s*=\s*/g;

/**
 * Locate every rewritable class attribute in HTML or JSX.
 *
 * Class values are reported as offsets into the original text, and callers
 * splice replacements back in rather than re-serializing a tree. A parser could
 * record offsets just as faithfully; the reason this is hand-rolled is
 * availability. Tailwind's own extractor is Rust in `@tailwindcss/oxide` and
 * cannot run here, and there is no browser-safe JSX parser in the dependency
 * tree — so a full parser would mean shipping one for the sake of finding
 * quoted strings after `class=`.
 *
 * Scanning is a single forward pass: both branches advance past the value they
 * consumed, so no region is examined twice.
 */
export function scan(source: string): ScanResult {
  const spans: ClassSpan[] = [];
  const skipped: SkippedSpan[] = [];

  // Recover from a previous call that threw mid-loop and left `lastIndex` dirty.
  ATTRIBUTE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ATTRIBUTE.exec(source)) !== null) {
    const attributeStart = match.index;
    const valueStart = ATTRIBUTE.lastIndex;
    const span = readValue(source, valueStart);

    if (span) {
      spans.push(span);
      // Resume past the value so quotes inside it cannot start a false match.
      ATTRIBUTE.lastIndex = span.end;
      continue;
    }

    // Resume past the whole expression, so markup quoted inside it — a class
    // string handed to a helper, say — is not mistaken for a real attribute.
    const end = skipExpression(source, valueStart);
    skipped.push({ start: attributeStart, end, reason: 'dynamic-expression' });
    ATTRIBUTE.lastIndex = end;
  }

  return { spans, skipped };
}

/**
 * Read the attribute value starting at `at`, or return null when it is not a
 * plain string we can safely rewrite.
 */
function readValue(source: string, at: number): ClassSpan | null {
  const char = source[at];

  if (char === '"' || char === "'") {
    return readQuoted(source, at, char);
  }

  if (char === '{') {
    return readBraced(source, at);
  }

  return null;
}

function readQuoted(source: string, at: number, quote: string): ClassSpan | null {
  const end = source.indexOf(quote, at + 1);
  if (end === -1) return null;

  const value = source.slice(at + 1, end);
  return { start: at + 1, end, value, tokens: tokenize(value) };
}

/**
 * A JSX expression container. Only a lone string or a template literal with no
 * interpolation is a value we can rewrite; anything else (`clsx(...)`, ternaries,
 * variables) is left untouched, since the literal fragments inside a conditional
 * describe class names whose presence depends on runtime state we cannot see.
 *
 * The offsets land inside the quotes inside the braces, so `className={'p-4'}`
 * rewrites to `className={'c-1'}` with the wrapper intact.
 */
function readBraced(source: string, at: number): ClassSpan | null {
  const openQuote = skipSpace(source, at + 1);
  const quote = source[openQuote];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;

  const inner = readQuoted(source, openQuote, quote);
  if (!inner) return null;

  // Template literals only qualify when nothing is interpolated.
  if (quote === '`' && inner.value.includes('${')) return null;

  return source[skipSpace(source, inner.end + 1)] === '}' ? inner : null;
}

/** Offset of the first non-whitespace character at or after `from`. */
function skipSpace(source: string, from: number): number {
  let index = from;
  while (index < source.length && /\s/.test(source[index]!)) index++;
  return index;
}

/**
 * Offset just past the attribute value starting at `at`, for a value we are not
 * rewriting. Braces are matched so nested calls and object literals are spanned
 * whole; quoted runs are skipped so a brace inside a string does not close it.
 */
function skipExpression(source: string, at: number): number {
  if (source[at] !== '{') return at;

  let depth = 0;

  for (let index = at; index < source.length; index++) {
    const char = source[index]!;

    if (char === '"' || char === "'" || char === '`') {
      const close = source.indexOf(char, index + 1);
      if (close === -1) return source.length;
      index = close;
      continue;
    }

    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index + 1;
  }

  return source.length;
}

/** Split a class value into individual class names. */
function tokenize(value: string): string[] {
  return value.split(/\s+/).filter(Boolean);
}
