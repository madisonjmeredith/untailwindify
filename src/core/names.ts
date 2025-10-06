/**
 * Generates the class names that replace utility strings.
 *
 * Names are derived from a hash of what the element is styled with, not from a
 * counter or a random source. Two consequences matter: running the tool twice on
 * the same markup produces the same stylesheet, so output can be diffed and
 * committed; and reordering elements in the input does not reshuffle every name,
 * so a small edit produces a small diff.
 */
/** Kept short and letter-initial so the result is valid CSS and easy to type. */
export const DEFAULT_PREFIX = 'c-';

export class Namer {
  readonly #prefix: string;
  readonly #length: number;
  readonly #assigned = new Map<string, string>();
  readonly #taken = new Set<string>();

  constructor(prefix = DEFAULT_PREFIX, length = 6) {
    this.#prefix = prefix;
    this.#length = length;
  }

  /** The class name for a signature, stable across calls and across runs. */
  nameFor(signature: string): string {
    const existing = this.#assigned.get(signature);
    if (existing) return existing;

    let name = '';
    for (let salt = 0; ; salt++) {
      name = this.#prefix + token(signature, salt, this.#length);
      if (!this.#taken.has(name)) break;
    }

    this.#assigned.set(signature, name);
    this.#taken.add(name);

    return name;
  }
}

/**
 * A short base36 token from a hash of the signature. The first character is
 * forced to a letter so the class name is valid CSS even with an empty prefix.
 */
function token(signature: string, salt: number, length: number): string {
  const digits = hash(`${salt}\u0000${signature}`).toString(36).padStart(length, '0');
  const body = digits.slice(-length);
  const first = body[0]!;

  return (/[0-9]/.test(first) ? 'abcdefghij'[Number(first)] : first) + body.slice(1);
}

/** FNV-1a, 32-bit. Small, dependency-free, and well spread for short strings. */
function hash(text: string): number {
  let value = 0x811c9dc5;

  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }

  return value >>> 0;
}
