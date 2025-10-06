import {
  hoistedKey,
  SELF,
  type AtRuleRef,
  type CandidateIndex,
  type FlatRule,
} from './attribute.ts';
import type { AstNode, Declaration, DesignSystem } from './compile.ts';
import { atRuleText, stringifyNodes } from './css.ts';
import type { GroupPlan } from './group.ts';
import { retargetMarkers } from './markers.ts';
import { sortDeclarations } from './order.ts';
import { foldCalc, inlineThemeVars } from './theme.ts';

export type EmitOptions = {
  /** Substitute theme variables with their values. */
  inlineTheme?: boolean;
  /** Reduce `calc(0.25rem * 4)` to `1rem`. */
  foldCalc?: boolean;
  /** Sort declarations alphabetically rather than in Tailwind's order. */
  alphabetize?: boolean;
};

export const EMIT_DEFAULTS: Required<EmitOptions> = {
  inlineTheme: true,
  foldCalc: true,
  alphabetize: true,
};

type Bucket = {
  atChain: AtRuleRef[];
  selector: string;
  declarations: Declaration[];
};

/** Separator for composite map keys, chosen so no selector can contain it. */
const UNIT = '\u0000';

/**
 * Render the stylesheet for a plan.
 *
 * Every utility on an element is merged into one rule per condition, so a run of
 * twelve classes becomes a single readable block rather than twelve one-property
 * rules.
 */
export function emitStylesheet(
  ds: DesignSystem,
  plan: GroupPlan,
  index: CandidateIndex,
  options: EmitOptions = {},
): { css: string; declarations: number } {
  const settings = { ...EMIT_DEFAULTS, ...options };

  const buckets: Bucket[] = [];
  const hoisted = new Map<string, AstNode>();

  for (const [className, candidates] of plan.rules) {
    const merged = new Map<string, Bucket>();

    for (const candidate of candidates) {
      const style = index.styles.get(candidate);
      if (!style) continue;

      for (const node of style.hoisted) hoisted.set(hoistedKey(node), node);
      for (const rule of style.rules) collect(merged, rule, className, plan);
    }

    buckets.push(...merged.values());
  }

  const transform = valueTransformer(ds, settings);
  for (const bucket of buckets) {
    bucket.declarations = prepare(bucket.declarations, transform, settings.alphabetize);
  }

  // Counted here rather than from the rendered text: the `@property` blocks
  // below carry semicolons of their own, and counting those would roughly
  // double the figure the ledger reports.
  const declarations = buckets.reduce((total, bucket) => total + bucket.declarations.length, 0);

  const rules = stringifyNodes(toNodes(buckets, chainOrder(ds, index)), { spaced: true });
  if (hoisted.size === 0) return { css: rules, declarations };

  // The `@property` blocks come last. They are Tailwind's plumbing rather than
  // anything the reader asked for, and CSS does not require them to be declared
  // before use -- so leading with them would bury the rules under boilerplate.
  const support = stringifyNodes([...hoisted.values()], { spaced: true });
  const css = [rules, '/* Custom properties the rules above rely on. */', support]
    .filter(Boolean)
    .join('\n\n');

  return { css, declarations };
}

/**
 * Add one utility's rule to an element's buckets.
 *
 * Declarations for the same condition accumulate in Tailwind's own emission
 * order and the last value of a property wins, which is exactly how the cascade
 * would have resolved them. That is what lets `p-4 px-2` come out right: both
 * set the inline padding, and the one Tailwind orders later is the one kept.
 */
function collect(merged: Map<string, Bucket>, rule: FlatRule, className: string, plan: GroupPlan) {
  const selector = retargetMarkers(rule.selector, plan.markerNames).replaceAll(
    SELF,
    `.${className}`,
  );
  const key = `${chainKey(rule.atChain)}${UNIT}${selector}`;
  const existing = merged.get(key);

  if (existing) existing.declarations.push(...rule.declarations);
  else merged.set(key, { atChain: rule.atChain, selector, declarations: [...rule.declarations] });
}

/**
 * Resolve declaration values, memoized.
 *
 * The same handful of values recur across almost every rule -- a page's worth of
 * spacing utilities resolves to a few dozen distinct lengths -- so caching turns
 * thousands of substitutions into tens.
 */
function valueTransformer(ds: DesignSystem, settings: Required<EmitOptions>) {
  const cache = new Map<string, string>();

  return (value: string): string => {
    const cached = cache.get(value);
    if (cached !== undefined) return cached;

    let result = value;
    if (settings.inlineTheme) result = inlineThemeVars(result, ds);
    if (settings.foldCalc) result = foldCalc(result);

    cache.set(value, result);
    return result;
  };
}

function prepare(
  declarations: Declaration[],
  transform: (value: string) => string,
  alphabetize: boolean,
): Declaration[] {
  // Keep the last declaration of each property, in first-seen position.
  const byProperty = new Map<string, Declaration>();
  for (const declaration of declarations) byProperty.set(declaration.property, declaration);

  const resolved = [...byProperty.values()].map((declaration) => {
    const value = transform(declaration.value ?? '');
    return value === declaration.value ? declaration : { ...declaration, value };
  });

  return alphabetize ? sortDeclarations(resolved) : resolved;
}

/**
 * Rank each at-rule chain by where Tailwind would place it.
 *
 * Ordering by first appearance in the document is not enough: an element using
 * only `lg:` can precede one using `md:`, which would emit the wide breakpoint
 * first and let it lose to the narrow one at wide widths. Walking every
 * candidate in the engine's own class order recovers the sequence Tailwind's
 * own stylesheet would have had.
 */
function chainOrder(ds: DesignSystem, index: CandidateIndex): Map<string, number> {
  const ranks = new Map<string, number>();
  const ordered = ds
    .getClassOrder(index.unique)
    .filter(([, order]) => order !== null)
    .sort(([, a], [, b]) => (a! < b! ? -1 : a! > b! ? 1 : 0));

  for (const [candidate] of ordered) {
    for (const rule of index.styles.get(candidate)?.rules ?? []) {
      const key = chainKey(rule.atChain);
      if (!ranks.has(key)) ranks.set(key, ranks.size);
    }
  }

  return ranks;
}

function chainKey(atChain: AtRuleRef[]): string {
  return atChain.map(atRuleText).join(UNIT);
}

/** Group buckets by at-rule chain and rebuild the nesting as AST nodes. */
function toNodes(buckets: Bucket[], ranks: Map<string, number>): AstNode[] {
  const chains = new Map<string, Bucket[]>();

  for (const bucket of buckets) {
    const key = chainKey(bucket.atChain);
    const group = chains.get(key);

    if (group) group.push(bucket);
    else chains.set(key, [bucket]);
  }

  const ordered = [...chains.entries()].sort(
    ([a], [b]) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity),
  );

  // Unconditional rules stand at the top level; a chain nests them in its
  // at-rules, so a group of `md:` rules shares one `@media` block.
  return ordered.flatMap(([, group]) => wrap(group[0]!.atChain, group.map(toRule)));
}

function toRule(bucket: Bucket): AstNode {
  return { kind: 'rule', selector: bucket.selector, nodes: bucket.declarations };
}

function wrap(atChain: AtRuleRef[], rules: AstNode[]): AstNode[] {
  return atChain.reduceRight<AstNode[]>(
    (inner, group) => [{ kind: 'at-rule', name: group.name, params: group.params, nodes: inner }],
    rules,
  );
}
