// renders the score in headless Chrome and writes out/score.wav + prints loudness per second
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path';
const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const browser = await chromium.launch({ args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });
await page.route('http://app.local/**', (r) => { const u = r.request().url(); if (u.endsWith('.mp3')) return r.fulfill({ contentType: 'audio/mpeg', body: fs.readFileSync(path.join(root, 'dist', u.split('/').pop())) }); r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(root, 'dist/index.html')) }); });
await page.route('https://cdn.jsdelivr.net/npm/three@0.187.0/build/**', (r) => { const f = r.request().url().split('/build/')[1]; r.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, 'node_modules/three/build', f)) }); });
await page.goto('http://app.local/?step=1');
await page.waitForFunction('window.__shotReady || window.__shotError', null, { timeout: 300000 });
const t0 = Date.now();
const data = await page.evaluate(async () => {
  await window.__music.prepare(); const b = window.__music.buf;
  const L = b.getChannelData(0), R = b.getChannelData(1), sr = b.sampleRate;
  const i16 = new Int16Array(L.length * 2); for (let i = 0; i < L.length; i++) { i16[2 * i] = Math.max(-1, Math.min(1, L[i])) * 32767; i16[2 * i + 1] = Math.max(-1, Math.min(1, R[i])) * 32767; }
  let bin = ''; const u8 = new Uint8Array(i16.buffer); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return { sr, n: L.length, b64: btoa(bin) };
});
console.log('rendered in', (Date.now() - t0) / 1000, 's');
const pcm = Buffer.from(data.b64, 'base64');
const hdr = Buffer.alloc(44); hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + pcm.length, 4); hdr.write('WAVE', 8); hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(2, 22); hdr.writeUInt32LE(data.sr, 24); hdr.writeUInt32LE(data.sr * 4, 28); hdr.writeUInt16LE(4, 32); hdr.writeUInt16LE(16, 34); hdr.write('data', 36); hdr.writeUInt32LE(pcm.length, 40);
fs.writeFileSync(path.join(root, 'out/score.wav'), Buffer.concat([hdr, pcm]));
const s = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2); const line = [];
for (let sec = 0; sec < Math.floor(data.n / data.sr); sec++) { let pk = 0, rms = 0; for (let i = sec * data.sr; i < (sec + 1) * data.sr; i++) { const v = Math.abs(s[2 * i]) / 32767; pk = Math.max(pk, v); rms += v * v; } rms = Math.sqrt(rms / data.sr); line.push(sec + ':' + (20 * Math.log10(rms + 1e-9)).toFixed(0) + '/' + (20 * Math.log10(pk + 1e-9)).toFixed(0)); }
console.log(line.join('  '));
await browser.close();
