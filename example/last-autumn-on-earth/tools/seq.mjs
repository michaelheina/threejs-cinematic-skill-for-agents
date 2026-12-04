// usage: node seq.mjs outDir "query" [frames] [dt] [width] [height]   -> outDir/f000.png ... (step mode, exact dt per frame)
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const [out, query = '', N = '12', DT = '0.0333', W = '1280', H = '720', SKIP = '0'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: +W, height: +H }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { const t = m.text(); if (!/GPU stall|Automatic fallback/.test(t)) logs.push('[' + m.type() + '] ' + t.slice(0, 600)); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
await page.route('http://app.local/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(root, 'dist/index.html')) }));
await page.route('https://cdn.jsdelivr.net/npm/three@0.187.0/build/**', (r) => { const f = r.request().url().split('/build/')[1]; r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'node_modules/three/build', f)) }); });
const t0 = Date.now();
await page.goto('http://app.local/?step=1&' + query);
await page.waitForFunction('window.__shotReady || window.__shotError', null, { timeout: 900000 });
const err = await page.evaluate('window.__shotError || null'); if (err) { console.log('[shotError] ' + err); process.exit(1); }
const fr = page.locator('#frame');
for (let i = 0; i < +SKIP; i++) await page.evaluate((dt) => window.__step(dt), +DT);
for (let i = 0; i < +N; i++) {
  await page.evaluate((dt) => window.__step(dt), +DT);
  await fr.screenshot({ path: path.join(out, 'f' + String(i).padStart(3, '0') + '.png') });
}
console.log('done in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log(logs.slice(0, 20).join('\n'));
await browser.close();
