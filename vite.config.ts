import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths so a built `dist/` works from any subdirectory (GitHub Pages).
  base: './',
  test: {
    // Node by default: the whole transform pipeline is pure string/AST work and
    // stays DOM-free on purpose. The browser-only piece is the preview verifier,
    // which is exercised in the app rather than under vitest.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
