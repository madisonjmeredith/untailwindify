import type { AstNode, Declaration, DesignSystem } from './compile.ts';
import { stringifyNodes, unescapeIdentifier } from './css.ts';

/** Placeholder standing in for the generated class, substituted when emitting. */
export const SELF = '&';

/** An enclosing conditional group, kept structured rather than pre-rendered. */
export type AtRuleRef = { name: string; params: string };

/** One rule a utility contributes, flattened out of its nesting. */
export type FlatRule = {
  /** Enclosing at-rules, outermost first, e.g. `@media` / `(width >= 40rem)`. */
  atChain: AtRuleRef[];
  /** The selector with the utility's own class replaced by {@link SELF}. */
  selector: string;
  declarations: Declaration[];
};

export type CandidateStyle = {
  candidate: string;
  rules: FlatRule[];
  /** Nodes that stand alone, such as `@property`, to hoist into the preamble. */
  hoisted: AstNode[];
};

export type CandidateIndex = {
  styles: Map<string, CandidateStyle>;
  /** Candidates the engine did not recognize, in first-seen order. */
  unknown: string[];
  /** Every distinct candidate seen, so callers need not dedupe again. */
  unique: string[];
};

/**
 * Resolve each candidate to the rules it contributes.
 *
 * Working one candidate at a time is what makes this unambiguous. Compiling the
 * whole set at once would mean matching Tailwind's escaped selectors back to the
 * classes that produced them; here the engine has already told us which AST
 * belongs to which utility.
 */
export function indexCandidates(ds: DesignSystem, candidates: string[]): CandidateIndex {
  const unique = [...new Set(candidates)];
  const asts = ds.candidatesToAst(unique);

  const styles = new Map<string, CandidateStyle>();
  const unknown: string[] = [];

  unique.forEach((candidate, index) => {
    const ast = asts[index];

    // An empty AST means the engine did not recognize the candidate. Markers
    // like `group` and `peer` land here too: they carry no declarations and
    // exist only for other utilities' selectors to refer to.
    if (!ast || ast.length === 0) {
      unknown.push(candidate);
      return;
    }

    styles.set(candidate, flattenCandidate(candidate, ast));
  });

  return { styles, unknown, unique };
}

/** Flatten one candidate's AST into rules plus nodes to hoist. */
export function flattenCandidate(candidate: string, ast: AstNode[]): CandidateStyle {
  const rules: FlatRule[] = [];
  const hoisted: AstNode[] = [];

  walk(ast, candidate, [], rules, hoisted);

  return { candidate, rules, hoisted };
}

function walk(
  nodes: AstNode[],
  candidate: string,
  atChain: AtRuleRef[],
  rules: FlatRule[],
  hoisted: AstNode[],
): void {
  for (const node of nodes) {
    if (node.kind === 'rule') {
      const selector = templateSelector(node.selector, candidate);

      // A rule that never mentions the utility's own class is not describing
      // this element -- keep it verbatim rather than merging it in.
      if (selector === null) {
        hoisted.push(node);
        continue;
      }

      const declarations = node.nodes.filter(
        (child): child is Declaration => child.kind === 'declaration',
      );
      if (declarations.length > 0) rules.push({ atChain, selector, declarations });

      // Nested rules (`&:hover` inside a rule) keep the same at-rule chain.
      walk(node.nodes, candidate, atChain, rules, hoisted);
      continue;
    }

    if (node.kind === 'at-rule') {
      // `@property` and `@keyframes` stand on their own; conditional groups
      // wrap rules that may still be ours, so descend and extend the chain.
      if (containsCandidate(node.nodes, candidate)) {
        const group = { name: node.name, params: node.params };
        walk(node.nodes, candidate, [...atChain, group], rules, hoisted);
      } else {
        hoisted.push(node);
      }
      continue;
    }

    if ('nodes' in node && node.nodes) {
      walk(node.nodes, candidate, atChain, rules, hoisted);
    }
  }
}

function containsCandidate(nodes: AstNode[], candidate: string): boolean {
  return nodes.some((node) => {
    if (node.kind === 'rule' && templateSelector(node.selector, candidate) !== null) return true;
    return 'nodes' in node && node.nodes ? containsCandidate(node.nodes, candidate) : false;
  });
}

/**
 * Replace the candidate's own class in a selector with {@link SELF}, or return
 * null when the selector does not mention it.
 *
 * The class can sit anywhere in the selector, not just at the front:
 * `space-y-4` compiles to `:where(.space-y-4 > :not(:last-child))`, and
 * `group-hover:flex` to `.group-hover\:flex:is(:where(.group):hover *)` -- where
 * only the first class is ours and `.group` belongs to another element.
 */
export function templateSelector(selector: string, candidate: string): string | null {
  return replaceClass(selector, candidate, SELF);
}

/**
 * Replace every `.className` in a selector with `replacement`, or return null
 * when the class does not appear. The whole token including its dot is
 * replaced, so callers supply a leading dot when they want one.
 */
export function replaceClass(
  selector: string,
  className: string,
  replacement: string,
): string | null {
  const matches = [...classTokens(selector)].filter(
    (token) => unescapeIdentifier(token.text) === className,
  );

  if (matches.length === 0) return null;

  let result = '';
  let cursor = 0;

  for (const token of matches) {
    result += selector.slice(cursor, token.start) + replacement;
    cursor = token.end;
  }

  return result + selector.slice(cursor);
}

/** Characters that cannot appear in an unescaped class name. */
const DELIMITER = /[\s,>+~()[\]:.#*|="'{}]/;

/** Every `.class` in a selector, with the offsets of the whole token. */
function* classTokens(selector: string): Generator<{ start: number; end: number; text: string }> {
  for (let index = 0; index < selector.length; index++) {
    const char = selector[index]!;

    if (char === '"' || char === "'") {
      index = skipString(selector, index);
      continue;
    }

    if (char !== '.') continue;

    const start = index;
    let cursor = index + 1;

    while (cursor < selector.length) {
      if (selector[cursor] === '\\') {
        // Escapes cover the next character, or a hex run and its terminator.
        const hex = /^\\[0-9a-fA-F]{1,6}\s?/.exec(selector.slice(cursor));
        cursor += hex ? hex[0].length : 2;
        continue;
      }
      if (DELIMITER.test(selector[cursor]!)) break;
      cursor++;
    }

    if (cursor > start + 1) {
      yield { start, end: cursor, text: selector.slice(start + 1, cursor) };
    }
    index = cursor - 1;
  }
}

function skipString(selector: string, at: number): number {
  const quote = selector[at];

  for (let index = at + 1; index < selector.length; index++) {
    if (selector[index] === '\\') index++;
    else if (selector[index] === quote) return index;
  }

  return selector.length;
}

/** A stable key for deduplicating hoisted nodes across candidates. */
export function hoistedKey(node: AstNode): string {
  return stringifyNodes([node]);
}
