// usage: node cams.mjs outPrefix list.json [width] [height] [extraQuery]
// list.json: [{ "name": "a", "cam": [px,py,pz,lx,ly,lz,fov,focus,blur] } | { "name": "t12", "tt": 12.0 }]   one page load, many views
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');
const root = path.resolve(import.meta.dirname, '..');
const [out, listFile, W = '1280', H = '720', extra = ''] = process.argv.slice(2);
const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: +W, height: +H }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { const t = m.text(); if (!/GPU stall|Automatic fallback/.test(t)) logs.push('[' + m.type() + '] ' + t.slice(0, 600)); });
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
await page.route('http://app.local/**', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(root, 'dist/index.html')) }));
await page.route('https://cdn.jsdelivr.net/npm/three@0.187.0/build/**', (r) => { const f = r.request().url().split('/build/')[1]; r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'node_modules/three/build', f)) }); });
const t0 = Date.now();
await page.goto('http://app.local/?step=1&fx=0.02,0.30,0.003,0.055&' + extra);
await page.waitForFunction('window.__shotReady || window.__shotError', null, { timeout: 900000 });
const err = await page.evaluate('window.__shotError || null'); if (err) { console.log('[shotError] ' + err); process.exit(1); }
const fr = page.locator('#frame'), files = [];
for (const it of list) {
  if (it.cam) await page.evaluate((a) => window.__cam(a), it.cam); else await page.evaluate((t) => window.__seek(t), it.tt);
  if (it.dt) await page.evaluate((d) => { window.__step(0); window.__step(d); }, it.dt); else await page.evaluate(() => { window.__step(0); window.__step(0); });
  const f = out + "_" + it.name + ".png"; try { await fr.screenshot({ path: f, timeout: 120000 }); files.push([f, it.name]); } catch (e) { console.log("SHOT FAIL", it.name, e.message.slice(0,200)); console.log(logs.slice(-20).join("\n")); console.log(await page.evaluate(() => { const e = document.querySelector("#frame"); if (!e) return "no #frame"; const r = e.getBoundingClientRect(); return JSON.stringify([r.width, r.height, getComputedStyle(e).visibility, getComputedStyle(e).display, getComputedStyle(e).opacity]); })); }
}
console.log('done in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log(logs.slice(0, 12).join('\n'));
await browser.close();
// contact sheet, 3 columns
const cols = 3, tw = 640, th = Math.round(tw * 9 / 21), rows = Math.ceil(files.length / cols);
const comps = [];
for (let i = 0; i < files.length; i++) {
  const label = Buffer.from(`<svg width="${tw}" height="22"><rect width="100%" height="100%" fill="#000"/><text x="6" y="16" font-family="monospace" font-size="14" fill="#fff">${files[i][1]}</text></svg>`);
  comps.push({ input: await sharp(files[i][0]).resize(tw, th).toBuffer(), left: (i % cols) * tw, top: Math.floor(i / cols) * (th + 22) + 22 });
  comps.push({ input: label, left: (i % cols) * tw, top: Math.floor(i / cols) * (th + 22) });
}
await sharp({ create: { width: cols * tw, height: rows * (th + 22), channels: 3, background: '#000' } }).composite(comps).jpeg({ quality: 88 }).toFile(out + '_sheet.jpg');
