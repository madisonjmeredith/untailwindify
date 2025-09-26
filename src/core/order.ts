/**
 * Shorthands whose longhands do not start with the shorthand's own name, so a
 * plain alphabetical sort would place them the wrong way round -- `bottom`
 * before `inset`, `column-gap` before `gap`. Prefix-named families
 * (`padding` / `padding-top`, `border` / `border-color`) already sort correctly
 * on their own and are not listed.
 */
const SHORTHANDS: Record<string, string[]> = {
  inset: [
    'top',
    'right',
    'bottom',
    'left',
    'inset-block',
    'inset-inline',
    'inset-block-start',
    'inset-block-end',
    'inset-inline-start',
    'inset-inline-end',
  ],
  gap: ['row-gap', 'column-gap'],
  'place-items': ['align-items', 'justify-items'],
  'place-content': ['align-content', 'justify-content'],
  'place-self': ['align-self', 'justify-self'],
};

/** True when `shorthand` can set the value of `longhand`. */
function governs(shorthand: string, longhand: string): boolean {
  if (shorthand === longhand) return false;
  if (shorthand === 'all') return !longhand.startsWith('--');
  if (longhand.startsWith(`${shorthand}-`)) return true;

  return SHORTHANDS[shorthand]?.includes(longhand) ?? false;
}

/**
 * Sort declarations alphabetically, keeping every shorthand ahead of the
 * longhands it can overwrite.
 *
 * Alphabetical order is only safe once each property appears at most once, which
 * merging already guarantees. The remaining hazard is that a shorthand resets
 * properties a longhand has already set, and for most families the shorthand is
 * a name prefix so it sorts first anyway. `inset` against `bottom` is the case
 * that would silently break, which is why the exceptions are listed rather than
 * inferred.
 *
 * The ordering is a topological sort rather than a sort-then-repair pass: with
 * two irregular families present at once, moving one shorthand into place can
 * push another out of it, and a repair pass has no way to notice.
 */
export function sortDeclarations<T extends { property: string }>(declarations: T[]): T[] {
  const sorted = [...declarations].sort((a, b) => compare(a.property, b.property));

  // The irregular families are the only ones alphabetical order gets wrong, so
  // most rules can skip the reordering entirely.
  if (!sorted.some((declaration) => IRREGULAR.has(declaration.property))) return sorted;

  const blockers = new Map<T, Set<T>>(
    sorted.map((declaration) => [
      declaration,
      new Set(sorted.filter((other) => governs(other.property, declaration.property))),
    ]),
  );

  const result: T[] = [];
  const remaining = [...sorted];

  while (remaining.length > 0) {
    // Already alphabetical, so the first unblocked entry is the right next one.
    const index = remaining.findIndex((declaration) =>
      [...blockers.get(declaration)!].every((blocker) => result.includes(blocker)),
    );

    // A cycle should be impossible, but emitting in alphabetical order beats
    // dropping declarations if one ever appears.
    const [next] = remaining.splice(index === -1 ? 0 : index, 1);
    result.push(next!);
  }

  return result;
}

const IRREGULAR = new Set(['all', ...Object.keys(SHORTHANDS)]);

/** Custom properties first, then alphabetical. */
function compare(a: string, b: string): number {
  const customA = a.startsWith('--');
  const customB = b.startsWith('--');

  if (customA !== customB) return customA ? -1 : 1;

  return a < b ? -1 : a > b ? 1 : 0;
}
