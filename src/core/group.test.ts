import { beforeAll, describe, expect, it } from 'vitest';
import { loadDesignSystem, type DesignSystem } from './compile.ts';
import { indexCandidates } from './attribute.ts';
import { classAttribute, planGroups } from './group.ts';
import { asMarker, retargetMarkers } from './markers.ts';
import { Namer } from './names.ts';
import { scan } from './scan.ts';

let ds: DesignSystem;

beforeAll(async () => {
  ds = await loadDesignSystem();
});

function plan(source: string, prefix?: string) {
  const spans = scan(source).spans;
  const index = indexCandidates(
    ds,
    spans.flatMap((span) => span.tokens),
  );
  return planGroups(ds, spans, index, { prefix });
}

/** The rewritten class value for each element, in source order. */
function attributes(source: string) {
  const result = plan(source);
  return result.elements.map((element) => classAttribute(element, result.markerNames));
}

describe('Namer', () => {
  it('is stable for a signature and distinct across signatures', () => {
    const namer = new Namer();

    expect(namer.nameFor('flex p-4')).toBe(namer.nameFor('flex p-4'));
    expect(namer.nameFor('flex p-4')).not.toBe(namer.nameFor('flex p-2'));
  });

  it('produces the same names in a fresh run', () => {
    expect(new Namer().nameFor('flex p-4')).toBe(new Namer().nameFor('flex p-4'));
  });

  it('is unaffected by the order signatures are requested in', () => {
    const forward = new Namer();
    const first = forward.nameFor('a');
    const second = forward.nameFor('b');

    const backward = new Namer();
    backward.nameFor('b');

    expect(backward.nameFor('a')).toBe(first);
    expect(new Namer().nameFor('b')).toBe(second);
  });

  it('honors a custom prefix and stays valid without one', () => {
    expect(new Namer('tw-').nameFor('flex')).toMatch(/^tw-/);
    expect(new Namer('').nameFor('flex')).toMatch(/^[a-z]/);
  });
});

describe('asMarker', () => {
  it('recognizes bare and named markers', () => {
    expect(asMarker('group')).toEqual({ name: 'group', kind: 'group' });
    expect(asMarker('peer')).toEqual({ name: 'peer', kind: 'peer' });
    expect(asMarker('group/card')).toEqual({ name: 'group/card', kind: 'group' });
  });

  it('rejects utilities that merely start with the word', () => {
    expect(asMarker('group-hover:flex')).toBeNull();
    expect(asMarker('grouped')).toBeNull();
    expect(asMarker('peers')).toBeNull();
  });
});

describe('retargetMarkers', () => {
  it('points a variant selector at the renamed ancestor', () => {
    const names = new Map([['group', 'c-abc']]);

    expect(retargetMarkers('&:is(:where(.group):hover *)', names)).toBe(
      '&:is(:where(.c-abc):hover *)',
    );
  });

  it('leaves selectors without markers alone', () => {
    expect(retargetMarkers('&:hover', new Map([['group', 'c-abc']]))).toBe('&:hover');
  });

  it('keeps named markers distinct from the bare one', () => {
    const names = new Map([
      ['group', 'c-bare'],
      ['group/card', 'c-named'],
    ]);

    expect(retargetMarkers(String.raw`&:is(:where(.group\/card):hover *)`, names)).toBe(
      '&:is(:where(.c-named):hover *)',
    );
  });
});

describe('planGroups', () => {
  it('gives elements with the same utilities the same class', () => {
    const source = '<a class="flex p-4"></a><b class="p-4 flex"></b>';
    const [first, second] = attributes(source);

    expect(first).toBe(second);
  });

  it('gives elements with different utilities different classes', () => {
    const [first, second] = attributes('<a class="flex"></a><b class="grid"></b>');

    expect(first).not.toBe(second);
  });

  it('emits one rule per distinct utility set', () => {
    const result = plan('<a class="flex"></a><b class="flex"></b><i class="grid"></i>');

    expect(result.rules.size).toBe(2);
  });

  it('keeps unrecognized classes as written', () => {
    const [value] = attributes('<a class="js-submit flex"></a>');

    expect(value).toMatch(/^c-\w+ js-submit$/);
  });

  it('leaves an element with no utilities without a generated class', () => {
    const result = plan('<a class="js-only"></a>');

    expect(result.elements[0]!.className).toBeUndefined();
    expect(classAttribute(result.elements[0]!, result.markerNames)).toBe('js-only');
  });

  it('renames markers consistently across elements', () => {
    const source = '<div class="group"><a class="group-hover:flex"></a></div><i class="group"></i>';
    const result = plan(source);
    const [outer, , sibling] = result.elements;

    const name = result.markerNames.get('group')!;
    expect(name).toBeTruthy();
    expect(classAttribute(outer!, result.markerNames)).toBe(name);
    expect(classAttribute(sibling!, result.markerNames)).toBe(name);
  });

  it('does not treat a marker as a utility', () => {
    const result = plan('<div class="group flex"></div>');

    expect(result.elements[0]!.candidates).toEqual(['flex']);
    expect(result.elements[0]!.markers.map((m) => m.name)).toEqual(['group']);
  });

  it('orders utilities canonically, so attribute order cannot change the class', () => {
    const first = plan('<a class="p-4 flex"></a>').elements[0]!.candidates;
    const second = plan('<a class="flex p-4"></a>').elements[0]!.candidates;

    expect(first).toEqual(second);
  });

  it('collapses a class repeated on one element', () => {
    expect(plan('<a class="flex flex"></a>').elements[0]!.candidates).toEqual(['flex']);
  });

  it('honors a custom prefix', () => {
    const result = plan('<a class="flex"></a>', 'tw-');

    expect(result.elements[0]!.className).toMatch(/^tw-/);
  });

  it('gives every element in a real fixture a class', () => {
    const source = '<div class="flex gap-2"><button class="rounded bg-blue-500">a</button></div>';

    for (const value of attributes(source)) {
      expect(value).toMatch(/^c-\w+$/);
    }
  });
});
