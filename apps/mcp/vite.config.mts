import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { createViteAliases } from '../../scripts/aliases.mjs';

/**
 * The MCP server is bundled rather than run from source, because internal `@nexdeck/*`
 * packages are wired through aliases and plain `node` cannot resolve them.
 * Node built-ins stay external; everything else is inlined so the result is a
 * single file that runs anywhere Node does.
 */
export default defineConfig({
  resolve: { alias: createViteAliases() },
  build: {
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: true,
    ssr: true,
    minify: false,
    rollupOptions: {
      input: fileURLToPath(new URL('./src/bin.ts', import.meta.url)),
      external: [
        ...builtinModules,
        ...builtinModules.map((m) => `node:${m}`),
        // The SDK is a real runtime dependency, installed alongside the bundle.
        /^@modelcontextprotocol\//,
      ],
      output: { entryFileNames: 'bin.js', format: 'esm', banner: '#!/usr/bin/env node' },
    },
  },
});
