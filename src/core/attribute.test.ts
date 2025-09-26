import { beforeAll, describe, expect, it } from 'vitest';
import { loadDesignSystem, type DesignSystem } from './compile.ts';
import { indexCandidates, templateSelector, type FlatRule } from './attribute.ts';
import { atRuleText, unescapeIdentifier } from './css.ts';

let ds: DesignSystem;

beforeAll(async () => {
  ds = await loadDesignSystem();
});

/** The single style a candidate resolves to, for the simple cases. */
function only(candidate: string) {
  const style = indexCandidates(ds, [candidate]).styles.get(candidate);
  expect(style, `expected ${candidate} to be recognized`).toBeDefined();
  return style!;
}

/** The enclosing at-rules of a flattened rule, as readable preludes. */
function chainOf(rule: FlatRule) {
  return rule.atChain.map(atRuleText);
}

function declarationsOf(candidate: string) {
  return only(candidate).rules.flatMap((rule) =>
    rule.declarations.map((d) => `${d.property}: ${d.value}${d.important ? ' !important' : ''}`),
  );
}

describe('unescapeIdentifier', () => {
  it('undoes backslash escapes', () => {
    expect(unescapeIdentifier(String.raw`hover\:bg-red-500`)).toBe('hover:bg-red-500');
    expect(unescapeIdentifier(String.raw`w-1\/2`)).toBe('w-1/2');
    expect(unescapeIdentifier(String.raw`\@container`)).toBe('@container');
  });

  it('undoes hex escapes, with and without the terminating space', () => {
    expect(unescapeIdentifier(String.raw`\32 xl\:flex`)).toBe('2xl:flex');
    expect(unescapeIdentifier(String.raw`\3a`)).toBe(':');
  });
});

describe('templateSelector', () => {
  it('replaces the candidate class wherever it appears', () => {
    expect(templateSelector('.flex', 'flex')).toBe('&');
    expect(templateSelector(String.raw`:where(.space-y-4 > :not(:last-child))`, 'space-y-4')).toBe(
      ':where(& > :not(:last-child))',
    );
  });

  it('leaves other elements’ classes alone', () => {
    const selector = String.raw`.group-hover\:flex:is(:where(.group):hover *)`;

    expect(templateSelector(selector, 'group-hover:flex')).toBe('&:is(:where(.group):hover *)');
  });

  it('returns null when the selector is not about this candidate', () => {
    expect(templateSelector('.group', 'flex')).toBeNull();
    expect(templateSelector('*, ::before', 'flex')).toBeNull();
  });

  it('ignores class-like text inside strings', () => {
    expect(templateSelector(String.raw`.flex[title=".flex"]`, 'flex')).toBe('&[title=".flex"]');
  });
});

describe('indexCandidates', () => {
  it('separates recognized candidates from unknown ones', () => {
    const index = indexCandidates(ds, ['flex', 'not-a-utility', 'js-hook']);

    expect([...index.styles.keys()]).toEqual(['flex']);
    expect(index.unknown).toEqual(['not-a-utility', 'js-hook']);
  });

  it('treats group and peer as unknown, since they emit nothing', () => {
    const index = indexCandidates(ds, ['group', 'peer']);

    expect(index.styles.size).toBe(0);
    expect(index.unknown).toEqual(['group', 'peer']);
  });

  it('deduplicates repeated candidates', () => {
    const index = indexCandidates(ds, ['flex', 'flex', 'flex']);

    expect(index.styles.size).toBe(1);
  });

  it('flattens a plain utility to one unconditional rule', () => {
    const style = only('flex');

    expect(style.rules).toHaveLength(1);
    expect(style.rules[0]).toMatchObject({ atChain: [], selector: '&' });
    expect(declarationsOf('flex')).toEqual(['display: flex']);
  });

  it('keeps arbitrary values intact', () => {
    expect(declarationsOf('w-[137px]')).toEqual(['width: 137px']);
  });

  it('carries the important flag', () => {
    expect(declarationsOf('!p-4')[0]).toContain('!important');
  });

  it('records nested at-rules outermost first', () => {
    const [rule] = only('sm:hover:underline').rules;

    expect(chainOf(rule!)).toEqual(['@media (width >= 40rem)', '@media (hover: hover)']);
    expect(rule!.selector).toBe('&:hover');
  });

  it('records the dark variant as a media query', () => {
    const [rule] = only('dark:bg-black').rules;

    expect(chainOf(rule!)).toEqual(['@media (prefers-color-scheme: dark)']);
    expect(rule!.selector).toBe('&');
  });

  it('handles a class the engine escapes as hex', () => {
    // `2xl:flex` starts with a digit, so Tailwind emits `.\32 xl\:flex` rather
    // than a backslash escape -- the case that motivates hex unescaping.
    expect(ds.candidatesToCss(['2xl:flex'])[0]).toContain(String.raw`\32 xl`);

    const [rule] = only('2xl:flex').rules;
    expect(rule!.selector).toBe('&');
    expect(chainOf(rule!)).toEqual(['@media (width >= 96rem)']);
  });

  it('records container queries', () => {
    const [rule] = only('@md:flex').rules;

    expect(chainOf(rule!)).toEqual(['@container (width >= 28rem)']);
  });

  it('keeps a sibling element’s marker class in the selector', () => {
    const [rule] = only('peer-checked:block').rules;

    expect(rule!.selector).toBe('&:is(:where(.peer):checked ~ *)');
  });

  it('templates a selector that targets descendants', () => {
    const [rule] = only('[&>svg]:size-4').rules;

    expect(rule!.selector).toBe('& > svg');
  });

  it('hoists @property rules instead of merging them into the element', () => {
    const style = only('before:content-["x"]');

    expect(style.rules).toHaveLength(1);
    expect(style.rules[0]!.selector).toBe('&::before');
    expect(style.hoisted).toHaveLength(1);
    expect(style.hoisted[0]).toMatchObject({ kind: 'at-rule', name: '@property' });
  });

  it('hoists @property alongside a rule that is itself wrapped in :where', () => {
    const style = only('space-y-4');

    expect(style.rules[0]!.selector).toBe(':where(& > :not(:last-child))');
    expect(style.hoisted[0]).toMatchObject({ kind: 'at-rule', name: '@property' });
  });

  it('finds every declaration of a multi-property utility', () => {
    expect(declarationsOf('size-4')).toEqual([
      'width: calc(var(--spacing) * 4)',
      'height: calc(var(--spacing) * 4)',
    ]);
  });
});
