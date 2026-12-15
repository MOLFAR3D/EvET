import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
const png = (path: string) => {
  const b = readFileSync(`public/${path}`);
  return { png: b.subarray(1, 4).toString() === 'PNG', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
};

describe('web app manifest', () => {
  it('opens as a standalone window inside the site folder', () => {
    // Relative paths resolve against the manifest, so the same build works at /EvET/ and at a root.
    expect(manifest).toMatchObject({ id: './', start_url: './', scope: './', display: 'standalone', short_name: 'NEXORA' });
    expect(manifest.name).toContain('NEXORA');
  });
  it('has 192 and 512 icons, plain and maskable, that exist and match their sizes', () => {
    for (const purpose of ['any', 'maskable'])
      for (const size of [192, 512]) {
        const icon = manifest.icons.find((i: { sizes: string; purpose: string }) => i.sizes === `${size}x${size}` && i.purpose === purpose);
        expect(icon, `${purpose} ${size}`).toBeDefined();
        expect(png(icon.src)).toEqual({ png: true, width: size, height: size });
      }
    for (const i of manifest.icons) expect(existsSync(`public/${i.src}`), i.src).toBe(true);
  });
  it('is linked from the page', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('<link rel="manifest" href="./manifest.webmanifest" />');
    expect(html).toContain('apple-touch-icon');
  });
});

describe('service worker template', () => {
  const sw = readFileSync('src/pwa/sw.template.js', 'utf8');
  it('has both markers the build replaces', () => {
    expect(sw).toContain("'__NEXORA_VERSION__'");
    expect(sw).toContain('__NEXORA_FILES__');
  });
  it('waits for the player before switching versions and never touches player data', () => {
    expect(sw).not.toMatch(/^\s*self\.skipWaiting\(\);/m);
    expect(sw).toContain("event.data?.type === 'SKIP_WAITING'");
    expect(sw).not.toMatch(/indexedDB\.|localStorage\./);
    expect(sw).toContain('key.startsWith(PREFIX)');
  });
  it('finds lazily loaded pages offline whatever Vary the server sends', () => {
    expect(sw.match(/ignoreVary: true/g)).toHaveLength(2);
  });
  it('lets ESI, SSO and images pass by its cache', () => {
    expect(sw).toContain('url.origin !== scope.origin');
  });
});
