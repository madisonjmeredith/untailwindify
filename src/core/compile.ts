import { __unstable__loadDesignSystem, compile } from 'tailwindcss';
import sources from 'virtual:tailwind-sources';

const ENTRY = '@import "tailwindcss";';

/**
 * Tailwind's stylesheets reference each other by relative path and we are not on
 * a filesystem, so resolution is by basename against the bundled sources. The
 * bare specifier `tailwindcss` is the package entry, which is `index.css`.
 */
async function loadStylesheet(id: string) {
  const key = id === 'tailwindcss' ? 'index.css' : id.replace(/^.*\//, '');
  const content = sources[key];

  if (content === undefined) {
    throw new Error(`untailwindify: cannot resolve stylesheet "${id}"`);
  }

  return { path: id, base: '/', content };
}

export type DesignSystem = Awaited<ReturnType<typeof __unstable__loadDesignSystem>>;
export type Compiler = Awaited<ReturnType<typeof compile>>;

/**
 * Tailwind does not export its AST types, so they are recovered from the one
 * method that returns them. Node kinds are `rule`, `at-rule`, `declaration`,
 * `comment`, `context`, and `at-root`.
 */
export type AstNode = ReturnType<DesignSystem['candidatesToAst']>[number][number];
export type StyleRule = Extract<AstNode, { kind: 'rule' }>;
export type AtRule = Extract<AstNode, { kind: 'at-rule' }>;
export type Declaration = Extract<AstNode, { kind: 'declaration' }>;

let designSystemPromise: Promise<DesignSystem> | undefined;
let compilerPromise: Promise<Compiler> | undefined;

/**
 * The design system is the read side of the engine: it parses candidates and
 * hands back one AST per utility, which is what lets us merge utilities without
 * ever parsing generated CSS text.
 */
export function loadDesignSystem(): Promise<DesignSystem> {
  designSystemPromise ??= __unstable__loadDesignSystem(ENTRY, { base: '/', loadStylesheet });
  return designSystemPromise;
}

/**
 * The compiler is the write side: it produces a full stylesheet for a candidate
 * list. We need it for the reference preview pane and for the preamble (theme
 * variables, preflight, and the `@property` block backing `--tw-*` internals),
 * none of which the design system emits on its own.
 */
export function loadCompiler(): Promise<Compiler> {
  compilerPromise ??= compile(ENTRY, { base: '/', loadStylesheet });
  return compilerPromise;
}
