import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Only in the build: the dev server needs inline scripts.
const CSP = "default-src 'self'; connect-src 'self' https://esi.evetech.net; img-src 'self' data: https://images.evetech.net; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'";
const csp = {
  name: 'csp',
  apply: 'build' as const,
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' as const }],
};

// base './' keeps every asset URL relative, so the same build works at
// https://<user>.github.io/<any-repo>/ and at a local root.
export default defineConfig({
  base: './',
  plugins: [react(), csp],
  worker: { format: 'es' },
  // Inlined fonts would be data: URLs, which the policy above refuses.
  build: { assetsInlineLimit: 0 },
  server: { port: 5183, strictPort: true },
  preview: { port: 4183, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'] },
});
