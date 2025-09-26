import { defineConfig } from 'vitest/config';
import { tailwindSources } from './build/tailwind-sources-plugin.ts';

export default defineConfig({
  // Relative paths so a built `dist/` works from any subdirectory (GitHub Pages).
  base: './',
  plugins: [tailwindSources()],
  test: {
    // Node by default: the whole transform pipeline is pure string/AST work and
    // stays DOM-free on purpose. The browser-only piece is the preview verifier,
    // which is exercised in the app rather than under vitest.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
