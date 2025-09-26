import type { AstNode, Declaration } from './compile.ts';

export const INDENT = '  ';

export type StringifyOptions = {
  depth?: number;
  /** Separate sibling blocks with a blank line, as a stylesheet usually reads. */
  spaced?: boolean;
};

/** Render one declaration, without the trailing semicolon. */
export function stringifyDeclaration(declaration: Declaration): string {
  const value = declaration.value ?? '';
  return `${declaration.property}: ${value}${declaration.important ? ' !important' : ''}`;
}

/**
 * Render Tailwind AST nodes as CSS text.
 *
 * Everything the tool emits goes through here -- the merged rules, the hoisted
 * `@property` blocks, the keyframes -- so indentation and spacing have a single
 * owner and cannot drift between one kind of output and another.
 */
export function stringifyNodes(nodes: AstNode[], options: StringifyOptions = {}): string {
  const { depth = 0, spaced = false } = options;

  const rendered = nodes.map((node) => stringifyNode(node, depth, spaced)).filter(Boolean);
  // Blank lines separate blocks, but a run of declarations stays tight.
  const separator = spaced && nodes.every((node) => node.kind !== 'declaration') ? '\n\n' : '\n';

  return rendered.join(separator);
}

function stringifyNode(node: AstNode, depth: number, spaced: boolean): string {
  const pad = INDENT.repeat(depth);

  switch (node.kind) {
    case 'declaration':
      return `${pad}${stringifyDeclaration(node)};`;

    case 'rule':
      return block(pad, node.selector, node.nodes, depth, spaced);

    case 'at-rule':
      return block(pad, atRuleText(node), node.nodes, depth, spaced);

    case 'comment':
      return `${pad}/*${node.value}*/`;

    // `context` and `at-root` are engine bookkeeping and carry no CSS of their own.
    default:
      return 'nodes' in node && node.nodes ? stringifyNodes(node.nodes, { depth, spaced }) : '';
  }
}

/** The text form of an at-rule's prelude, e.g. `@media (width >= 48rem)`. */
export function atRuleText(rule: { name: string; params: string }): string {
  return `${rule.name}${rule.params ? ` ${rule.params}` : ''}`;
}

function block(
  pad: string,
  prelude: string,
  nodes: AstNode[],
  depth: number,
  spaced: boolean,
): string {
  if (nodes.length === 0) return '';

  return `${pad}${prelude} {\n${stringifyNodes(nodes, { depth: depth + 1, spaced })}\n${pad}}`;
}

/**
 * Expand CSS escapes in an identifier: `\:` is a literal colon, and `\32 ` is a
 * hex code point with an optional trailing space. Tailwind escapes generated
 * class names with both forms -- `sm:flex` becomes `.sm\:flex`, `2xl:flex`
 * becomes `.\32 xl\:flex` -- so recognizing a class name in a selector means
 * undoing them rather than trying to reproduce them.
 */
export function unescapeIdentifier(text: string): string {
  let result = '';

  for (let index = 0; index < text.length; index++) {
    if (text[index] !== '\\') {
      result += text[index];
      continue;
    }

    const hex = /^[0-9a-fA-F]{1,6}/.exec(text.slice(index + 1, index + 7));

    if (hex) {
      result += String.fromCodePoint(parseInt(hex[0], 16));
      index += hex[0].length;
      // A single whitespace character terminates the escape and is consumed.
      if (/\s/.test(text[index + 1] ?? '')) index++;
      continue;
    }

    result += text[index + 1] ?? '';
    index++;
  }

  return result;
}
