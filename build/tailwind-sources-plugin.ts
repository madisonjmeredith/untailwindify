import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const VIRTUAL_ID = 'virtual:tailwind-sources';
const RESOLVED_ID = '\0' + VIRTUAL_ID;

/** The stylesheets Tailwind's engine may ask `loadStylesheet` to resolve. */
const SOURCES = ['index.css', 'preflight.css', 'theme.css', 'utilities.css'] as const;

/**
 * Exposes Tailwind's own stylesheets to browser code as a virtual module.
 *
 * Reading them with `?raw` is the obvious move and does not work: Vite's CSS
 * pipeline claims `.css` imports before the raw loader sees them, and every
 * import silently evaluates to an empty string rather than failing. An empty
 * theme then produces an engine that resolves `w-[137px]` but not `bg-red-500`,
 * which is a confusing way to find out. Reading from disk at transform time is
 * unambiguous and behaves the same in dev, build, and vitest.
 */
export function tailwindSources(): Plugin {
  return {
    name: 'untailwindify:tailwind-sources',
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;

      const require = createRequire(import.meta.url);
      const entries = SOURCES.map((name) => {
        const content = readFileSync(require.resolve(`tailwindcss/${name}`), 'utf8');
        return `${JSON.stringify(name)}: ${JSON.stringify(content)}`;
      });

      return `export default {${entries.join(',')}};`;
    },
  };
}
