// Draws the application icons from the NEXORA mark. Needs Playwright with Chromium, which is not a
// project dependency: run where it is installed, for example `NODE_PATH=$(npm root -g) node scripts/build-icons.mjs`.
// The PNG files are committed, the build does not run this script.
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// CommonJS resolution also finds a global install through NODE_PATH.
const { chromium } = createRequire(import.meta.url)('playwright');

const BG = '#06090c';
const mark = (scale) => {
  // The mark lives on a 24 px grid. `scale` is the share of the icon it fills.
  const k = scale / 1;
  const off = (24 - 24 * k) / 2;
  return `<g transform="translate(${off} ${off}) scale(${k})">
    <path d="M5.5 20V4l4.2 4.9M18.5 4v16l-4.2-4.9" fill="none" stroke="#dae4e9" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="m12 8.9 3.1 3.1-3.1 3.1L8.9 12z" fill="#5cc1da"/></g>`;
};
// "any": the same rounded tile as icon.svg. "maskable": full bleed, the mark inside the 80% safe circle.
const svg = (maskable) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  ${maskable ? `<rect width="24" height="24" fill="${BG}"/>${mark(0.62)}` : `<rect width="24" height="24" rx="4" fill="${BG}"/>${mark(1)}`}</svg>`;

const out = [
  ['icon-192.png', 192, false], ['icon-512.png', 512, false],
  ['maskable-192.png', 192, true], ['maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, maskable] of out) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(maskable).replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await writeFile(`public/icons/${name}`, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }));
}
await browser.close();
console.log(`Written ${out.length} icons to public/icons`);
