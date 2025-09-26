import type { CandidateIndex } from './attribute.ts';
import type { DesignSystem } from './compile.ts';
import type { ClassSpan } from './scan.ts';
import { asMarker, type Marker } from './markers.ts';
import { Namer } from './names.ts';

export type ElementPlan = {
  span: ClassSpan;
  /** Recognized utilities, in Tailwind's canonical order. */
  candidates: string[];
  /** Markers on this element, which keep their own shared class names. */
  markers: Marker[];
  /** Classes we did not recognize, kept as written. */
  passthrough: string[];
  /** The generated class, absent when the element has no utilities. */
  className?: string;
};

export type GroupPlan = {
  elements: ElementPlan[];
  /** Canonical utility list keyed by the generated class name. */
  rules: Map<string, string[]>;
  /** Generated class name for each marker, keyed by the marker as written. */
  markerNames: Map<string, string>;
};

/**
 * Assign generated class names to elements.
 *
 * Elements are keyed by the set of utilities they carry, in Tailwind's canonical
 * order, so `p-2 flex` and `flex p-2` are recognized as the same thing and three
 * identical buttons collapse to one rule instead of three.
 */
export function planGroups(
  ds: DesignSystem,
  spans: ClassSpan[],
  index: CandidateIndex,
  options: { prefix?: string } = {},
): GroupPlan {
  const namer = new Namer(options.prefix);
  const elements: ElementPlan[] = [];
  const rules = new Map<string, string[]>();
  const markerNames = new Map<string, string>();

  for (const span of spans) {
    const candidates: string[] = [];
    const markers: Marker[] = [];
    const passthrough: string[] = [];

    for (const token of span.tokens) {
      if (index.styles.has(token)) {
        // A class repeated on one element contributes nothing the second time.
        if (!candidates.includes(token)) candidates.push(token);
        continue;
      }

      const marker = asMarker(token);
      if (marker) {
        if (!markers.some((m) => m.name === marker.name)) markers.push(marker);
        continue;
      }

      if (!passthrough.includes(token)) passthrough.push(token);
    }

    for (const marker of markers) {
      if (!markerNames.has(marker.name)) {
        markerNames.set(marker.name, namer.nameFor(`marker:${marker.name}`));
      }
    }

    const ordered = canonicalOrder(ds, candidates);
    const element: ElementPlan = { span, candidates: ordered, markers, passthrough };

    if (ordered.length > 0) {
      const className = namer.nameFor(ordered.join(' '));
      element.className = className;
      rules.set(className, ordered);
    }

    elements.push(element);
  }

  return { elements, rules, markerNames };
}

/** The class value to write back for an element. */
export function classAttribute(element: ElementPlan, markerNames: Map<string, string>): string {
  const markers = element.markers.map((marker) => markerNames.get(marker.name) ?? marker.name);

  return [element.className, ...markers, ...element.passthrough].filter(Boolean).join(' ');
}

/**
 * Sort utilities the way Tailwind orders them in a stylesheet. Using the
 * engine's own order means the merged declarations land in the sequence the
 * cascade already resolved, so `p-4 px-2` keeps meaning what it meant.
 */
function canonicalOrder(ds: DesignSystem, candidates: string[]): string[] {
  if (candidates.length < 2) return [...candidates];

  const order = new Map(ds.getClassOrder(candidates));

  return [...candidates].sort((a, b) => {
    const left = order.get(a);
    const right = order.get(b);

    if (left === null || left === undefined) return right === null || right === undefined ? 0 : 1;
    if (right === null || right === undefined) return -1;
    if (left === right) return 0;

    return left < right ? -1 : 1;
  });
}
