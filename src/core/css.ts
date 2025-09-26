import type { AstNode, Declaration } from './compile.ts';

const INDENT = '  ';

/** Render one declaration, without the trailing semicolon. */
export function stringifyDeclaration(declaration: Declaration): string {
  const value = declaration.value ?? '';
  return `${declaration.property}: ${value}${declaration.important ? ' !important' : ''}`;
}

/**
 * Render Tailwind AST nodes as CSS text.
 *
 * Used both for the stylesheet we hand back and, in the candidate index, to give
 * hoisted nodes such as `@property` a stable identity for deduplication.
 */
export function stringifyNodes(nodes: AstNode[], depth = 0): string {
  return nodes
    .map((node) => stringifyNode(node, depth))
    .filter(Boolean)
    .join('\n');
}

function stringifyNode(node: AstNode, depth: number): string {
  const pad = INDENT.repeat(depth);

  switch (node.kind) {
    case 'declaration':
      return `${pad}${stringifyDeclaration(node)};`;

    case 'rule':
      return block(pad, node.selector, node.nodes, depth);

    case 'at-rule':
      return block(pad, `${node.name}${node.params ? ` ${node.params}` : ''}`, node.nodes, depth);

    case 'comment':
      return `${pad}/*${node.value}*/`;

    // `context` and `at-root` are engine bookkeeping and carry no CSS of their own.
    default:
      return 'nodes' in node && node.nodes ? stringifyNodes(node.nodes, depth) : '';
  }
}

function block(pad: string, prelude: string, nodes: AstNode[], depth: number): string {
  if (nodes.length === 0) return `${pad}${prelude} {}`;

  return `${pad}${prelude} {\n${stringifyNodes(nodes, depth + 1)}\n${pad}}`;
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
