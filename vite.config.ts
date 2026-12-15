import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Only in the build: the dev server needs inline scripts.
const CSP = "default-src 'self'; connect-src 'self' https://esi.evetech.net https://login.eveonline.com; img-src 'self' data: https://images.evetech.net; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'";
const csp = {
  name: 'csp',
  apply: 'build' as const,
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' as const }],
};

// Service worker for the installed application. Its version is a hash of every file it caches, so any
// change of the build gives a new worker, and the browser offers the update. See src/pwa/sw.template.js.
const listFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)]));
const pwa = {
  name: 'nexora-sw',
  apply: 'build' as const,
  generateBundle(_: unknown, bundle: Record<string, { type: string; fileName: string; code?: string; source?: string | Uint8Array }>) {
    const hash = createHash('sha256');
    const files: string[] = [];
    for (const f of Object.values(bundle).sort((a, b) => (a.fileName < b.fileName ? -1 : 1))) {
      hash.update(f.fileName).update(f.type === 'chunk' ? f.code! : f.source!);
      // Every browser that runs a service worker reads woff2, the older woff copies are never asked for.
      if (f.fileName !== 'index.html' && !/\.(map|woff)$/.test(f.fileName)) files.push(f.fileName);
    }
    for (const path of listFiles('public').sort()) {
      const name = relative('public', path).split('\\').join('/');
      hash.update(name).update(readFileSync(path));
      files.push(name);
    }
    // The worker's own code is part of the version too: a fix there must give a new cache.
    const template = readFileSync('src/pwa/sw.template.js', 'utf8');
    hash.update(template);
    const version = hash.digest('hex').slice(0, 16);
    const source = template
      .replace("'__NEXORA_VERSION__'", JSON.stringify(version))
      .replace('__NEXORA_FILES__', JSON.stringify(['./', ...files]));
    (this as unknown as { emitFile: (f: object) => void }).emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
};

// base './' keeps every asset URL relative, so the same build works at
// https://<user>.github.io/<any-repo>/ and at a local root.
export default defineConfig({
  base: './',
  plugins: [react(), csp, pwa],
  worker: { format: 'es' },
  // Inlined fonts would be data: URLs, which the policy above refuses.
  build: { assetsInlineLimit: 0 },
  server: { port: 5183, strictPort: true },
  preview: { port: 4183, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'] },
});
