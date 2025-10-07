import { indexCandidates } from './attribute.ts';
import { applyCompat, type Rename } from './compat-v3.ts';
import { loadCompiler, loadDesignSystem, type DesignSystem } from './compile.ts';
import { stringifyNodes } from './css.ts';
import { emitStylesheet, EMIT_DEFAULTS, type EmitOptions } from './emit.ts';
import { classAttribute, planGroups, type ElementPlan } from './group.ts';
import { rewrite } from './rewrite.ts';
import { scan, type SkippedSpan } from './scan.ts';

export { EMIT_DEFAULTS };
export { DEFAULT_PREFIX } from './names.ts';
export type { ElementPlan };

export type UntailwindifyOptions = EmitOptions & {
  /** Prepended to every generated class name. */
  prefix?: string;
};

export type UntailwindifyResult = {
  markup: string;
  css: string;
  /** Classes passed through untouched because nothing recognized them. */
  unknown: string[];
  /** Tailwind v3 spellings rewritten so the v4 engine could resolve them. */
  renames: Rename[];
  /** Attributes left alone because their value is computed at runtime. */
  skipped: SkippedSpan[];
  /** Which generated class each element received, for the preview verifier. */
  elements: ElementPlan[];
  /** Every distinct class seen in the input, for {@link referenceStylesheet}. */
  candidates: string[];
  stats: { elements: number; rules: number; utilities: number; declarations: number };
};

/**
 * Turn markup full of utility classes into markup plus a stylesheet.
 *
 * The two outputs are meant to be interchangeable with the input: same elements,
 * same computed styles, no Tailwind.
 */
export async function untailwindify(
  source: string,
  options: UntailwindifyOptions = {},
): Promise<UntailwindifyResult> {
  const ds = await loadDesignSystem();

  const scanned = scan(source);
  const { spans, renames } = applyCompat(ds, scanned.spans);
  const skipped = scanned.skipped;

  const index = indexCandidates(
    ds,
    spans.flatMap((span) => span.tokens),
  );
  const plan = planGroups(ds, spans, index, { prefix: options.prefix });

  const markup = rewrite(
    source,
    plan.elements.map((element) => ({
      span: element.span,
      value: classAttribute(element, plan.markerNames),
    })),
  );

  const { css: stylesheet, declarations } = emitStylesheet(ds, plan, index, options);

  return {
    markup,
    css: [usedKeyframes(ds, stylesheet), stylesheet].filter(Boolean).join('\n\n'),
    // Markers reach `index.unknown` because they emit no CSS, but they are
    // handled -- renamed, and pointed at by the selectors that need them. Only
    // classes nothing claimed belong in a report of what was not understood.
    unknown: [...new Set(plan.elements.flatMap((element) => element.passthrough))],
    renames,
    skipped,
    elements: plan.elements,
    candidates: index.unique,
    stats: {
      elements: plan.elements.length,
      rules: plan.rules.size,
      utilities: index.styles.size,
      declarations,
    },
  };
}

/**
 * Emit the `@keyframes` an animation utility depends on.
 *
 * Keyframes live in the theme rather than in any utility's own output, so
 * `animate-spin` resolves to `animation: spin 1s linear infinite` and nothing
 * else -- a stylesheet naming an animation it never defines. Only the keyframes
 * actually referenced are included.
 */
function usedKeyframes(ds: DesignSystem, css: string): string {
  const used = ds.theme
    .getKeyframes()
    .filter((node) => node.params && new RegExp(`\\b${escapeRegExp(node.params)}\\b`).test(css));

  return used.length > 0 ? stringifyNodes(used, { spaced: true }) : '';
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tailwind's own output for the same classes.
 *
 * Only the preview needs this, and compiling it is not free on a large paste, so
 * it is requested rather than produced with every result.
 */
export async function referenceStylesheet(candidates: string[]): Promise<string> {
  const compiler = await loadCompiler();

  return compiler.build(candidates);
}
