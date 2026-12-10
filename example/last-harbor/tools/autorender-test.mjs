// Headless check of the auto-render page: renders 1.5 s at 384x164 with one sub-frame, saves the download, then reloads
// the page (a restored tab) and checks that it does not start again. usage: node tools/autorender-test.mjs
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8').replace('<head>', '<head><script>window.__RENDER_PAGE = true; window.__RENDER_AUTO = true; window.__RENDER_NAME = "test-part"; window.__RENDER_W = 384; window.__RENDER_H = 164;</script>');
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ acceptDownloads: true }); const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
// WebCodecs needs a secure context: serve the page on an https origin
await page.route('https://app.local/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
await page.route('https://cdn.jsdelivr.net/npm/three@0.187.0/build/**', (r) => { const f = r.request().url().split('/build/')[1]; r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'node_modules/three/build', f)) }); });
const dl = page.waitForEvent('download', { timeout: 1500000 });
await page.goto('https://app.local/?N=1&to=1.5');
const d = await dl; fs.mkdirSync(path.join(root, 'out'), { recursive: true }); const f = path.join(root, 'out/autorender-test.webm'); await d.saveAs(f);
console.log('download', d.suggestedFilename(), fs.statSync(f).size, 'bytes |', await page.title());
await page.reload(); await page.waitForTimeout(12000);
console.log('after reload:', await page.evaluate(() => (window.__offline && window.__offline.S && window.__offline.S.state) || 'n/a'), '(expected: ready, not rendering)');
await b.close();
