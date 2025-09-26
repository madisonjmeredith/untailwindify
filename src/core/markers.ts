import { replaceClass } from './attribute.ts';

/**
 * A `group` or `peer` class: a marker that emits no CSS of its own and exists
 * purely so another element's variant selector can point at it.
 */
export type Marker = {
  /** The class as written, e.g. `group` or `group/card`. */
  name: string;
  kind: 'group' | 'peer';
};

const MARKER = /^(group|peer)(\/[^\s/]+)?$/;

/** Recognize `group`, `peer`, and their named forms `group/card`, `peer/toggle`. */
export function asMarker(candidate: string): Marker | null {
  const match = MARKER.exec(candidate);

  return match ? { name: candidate, kind: match[1] as 'group' | 'peer' } : null;
}

/**
 * Point a selector's marker references at their generated class names.
 *
 * This is what keeps `group-hover:` working after renaming. The variant compiles
 * to a selector like `&:is(:where(.group):hover *)`, where `.group` names a
 * *different* element -- an ancestor. Rename that ancestor's classes without
 * rewriting the reference and the child's hover state silently stops applying,
 * with no error and nothing obviously wrong in the output.
 */
export function retargetMarkers(selector: string, markerNames: Map<string, string>): string {
  let result = selector;

  for (const [marker, className] of markerNames) {
    result = replaceClass(result, marker, `.${className}`) ?? result;
  }

  return result;
}
