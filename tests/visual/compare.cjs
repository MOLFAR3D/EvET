// Before/after sheets: node tests/visual/compare.cjs name:before.jpg:after.jpg ... (writes to cmp/ in the current folder).
const { chromium } = require('playwright');
const path = require('path');
const pairs = process.argv.slice(2).map((x) => x.split(':'));
require('fs').mkdirSync('cmp', { recursive: true });
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 2000, height: 300 } });
  for (const [name, before, after] of pairs) {
    await p.setContent(`<html><body style="margin:0;background:#05070a;color:#dde4eb;font:600 28px sans-serif;display:grid;grid-template-columns:1fr 1fr;gap:24px;padding:24px;align-items:start">
      <div><div style="margin-bottom:12px;color:#8b99aa">ДО (v0.9.0-beta.3)</div><img src="data:image/jpeg;base64,${require("fs").readFileSync(before).toString("base64")}" style="width:100%;border:1px solid #2e3b4c"></div>
      <div><div style="margin-bottom:12px;color:#55b8d0">ПІСЛЯ</div><img src="data:image/jpeg;base64,${require("fs").readFileSync(after).toString("base64")}" style="width:100%;border:1px solid #2e3b4c"></div></body></html>`);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `cmp/${name}.jpg`, fullPage: true, type: 'jpeg', quality: 78 });
  }
  await b.close();
})();
