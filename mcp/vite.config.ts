// Builds the Neural Link server into one file that needs only Node 20+: npm run build:mcp
import { defineConfig } from 'vite';

export default defineConfig({
  // public/ belongs to the web application only.
  publicDir: false,
  build: {
    ssr: 'mcp/server.ts',
    outDir: 'dist/mcp',
    emptyOutDir: false,
    target: 'node20',
    minify: false,
    rolldownOptions: { output: { entryFileNames: 'nexora-mcp.mjs', banner: '#!/usr/bin/env node' } },
  },
  ssr: { noExternal: true, target: 'node' },
});
