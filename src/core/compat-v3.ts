import type { DesignSystem } from './compile.ts';
import type { ClassSpan } from './scan.ts';

export type Rename = {
  from: string;
  to: string;
  /** Merged into `to` and dropped, for the opacity pairs. */
  absorbed?: string;
};

/**
 * Utilities that v4 dropped outright, where the v4 spelling means the same thing.
 *
 * Deliberately short. Most v3 names still resolve in v4.3 -- `flex-shrink-0`,
 * `overflow-ellipsis`, `decoration-slice`, `max-w-screen-md` and the rest are
 * kept as aliases with their original values -- so rewriting them would be churn
 * that changes no output. Only names the engine genuinely cannot resolve belong
 * here.
 */
const RENAMED: Record<string, string> = {
  'blur-0': 'blur-none',
  'backdrop-blur-0': 'backdrop-blur-none',
};

/**
 * The `*-opacity-*` families, removed in v4 in favor of a slash on the color.
 * These are the one real gap: `bg-opacity-50` resolves to nothing at all.
 */
const OPACITY = /^(bg|text|border|divide|ring|placeholder)-opacity-(.+)$/;

/** Split `md:hover:bg-red-500` into its variants and the utility itself. */
export function splitVariants(candidate: string): { variants: string; base: string } {
  let depth = 0;
  let start = 0;

  for (let index = 0; index < candidate.length; index++) {
    const char = candidate[index]!;

    // Arbitrary values and variants carry colons of their own: `[&:hover]:flex`.
    if (char === '[' || char === '(') depth++;
    else if (char === ']' || char === ')') depth--;
    else if (char === ':' && depth === 0) start = index + 1;
  }

  return { variants: candidate.slice(0, start), base: candidate.slice(start) };
}

/**
 * Rewrite Tailwind v3 spellings the v4 engine cannot resolve.
 *
 * Runs only against candidates that produce no CSS, so a name valid in both
 * versions is always read as v4 and nothing is rewritten on a guess.
 */
export function applyCompat(
  ds: DesignSystem,
  spans: ClassSpan[],
): { spans: ClassSpan[]; renames: Rename[] } {
  const renames: Rename[] = [];
  const resolves = resolver(ds);

  const rewritten = spans.map((span) => {
    const tokens = [...span.tokens];
    const dropped = new Set<number>();

    tokens.forEach((token, index) => {
      if (resolves(token)) return;

      const { variants, base } = splitVariants(token);

      const renamed = RENAMED[base];
      if (renamed && resolves(variants + renamed)) {
        renames.push({ from: token, to: variants + renamed });
        tokens[index] = variants + renamed;
        return;
      }

      const opacity = OPACITY.exec(base);
      if (!opacity) return;

      const [, family, amount] = opacity;
      const target = findColor(tokens, dropped, variants, family!, resolves);
      if (target === -1) return;

      const merged = `${tokens[target]}/${amount}`;
      if (!resolves(merged)) return;

      renames.push({ from: tokens[target]!, to: merged, absorbed: token });
      tokens[target] = merged;
      dropped.add(index);
    });

    return dropped.size === 0 && tokens.every((token, index) => token === span.tokens[index])
      ? span
      : { ...span, tokens: tokens.filter((_, index) => !dropped.has(index)) };
  });

  return { spans: rewritten, renames };
}

/**
 * The color utility an opacity class was modifying: same family, same variants,
 * and carrying no opacity of its own yet.
 */
function findColor(
  tokens: string[],
  dropped: Set<number>,
  variants: string,
  family: string,
  resolves: (candidate: string) => boolean,
): number {
  return tokens.findIndex((token, index) => {
    if (dropped.has(index)) return false;

    const parts = splitVariants(token);
    if (parts.variants !== variants) return false;
    if (!parts.base.startsWith(`${family}-`) || parts.base.includes('/')) return false;

    return resolves(`${token}/50`);
  });
}

/** Memoized, since the same class recurs across a document. */
function resolver(ds: DesignSystem) {
  const cache = new Map<string, boolean>();

  return (candidate: string): boolean => {
    const known = cache.get(candidate);
    if (known !== undefined) return known;

    const resolved = ds.candidatesToCss([candidate])[0] !== null;
    cache.set(candidate, resolved);

    return resolved;
  };
}
