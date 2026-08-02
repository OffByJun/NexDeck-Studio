import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { createViteAliases } from '../../scripts/aliases.mjs';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Internal `@nexdeck/*` packages are consumed as TypeScript source through
 * aliases rather than through node_modules links (see scripts/aliases.mjs), so
 * every build target resolves them the same way and gets them bundled.
 */
const alias = createViteAliases();

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: r('./electron/main/index.ts') },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: r('./electron/preload/index.ts') },
        // The preload runs in a sandboxed context; a CommonJS bundle is what
        // Electron can load there without extra flags.
        output: { format: 'cjs' },
      },
    },
  },
  renderer: {
    root: r('./src'),
    plugins: [react()],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: r('./src/index.html') },
      },
    },
  },
});
