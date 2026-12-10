// usage: node flick.mjs dir [gain]  -> prints temporal stats, writes dir/_flick.png (frame-rate flicker map) and dir/_range.png
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const [dir, GAIN = '12'] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => /^f\d+\.png$/.test(f)).sort();
const fr = []; let W = 0, H = 0;
for (const f of files) { const { data, info } = await sharp(path.join(dir, f)).removeAlpha().raw().toBuffer({ resolveWithObject: true }); W = info.width; H = info.height; const l = new Float32Array(W * H); for (let i = 0; i < W * H; i++) l[i] = 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2]; fr.push(l); }
const n = fr.length, fl = new Float32Array(W * H), rg = new Float32Array(W * H);
for (let p = 0; p < W * H; p++) { let s = 0, mn = 1e9, mx = -1e9; for (let i = 0; i < n; i++) { const v = fr[i][p]; if (v < mn) mn = v; if (v > mx) mx = v; if (i > 0 && i < n - 1) s += Math.abs(v - 0.5 * (fr[i - 1][p] + fr[i + 1][p])); } fl[p] = s / (n - 2); rg[p] = mx - mn; }
const stat = (a, y0, y1) => { const v = []; for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) v.push(a[y * W + x]); v.sort((a, b) => a - b); const m = v.reduce((s, x) => s + x, 0) / v.length; return m.toFixed(3) + ' p99=' + v[Math.floor(v.length * 0.99)].toFixed(2) + ' max=' + v[v.length - 1].toFixed(1); };
console.log(dir, n, 'frames', W + 'x' + H);
console.log(' flicker (2nd diff, 8-bit luma)  all:', stat(fl, 0, H), '| top:', stat(fl, 0, H / 3 | 0), '| mid:', stat(fl, H / 3 | 0, 2 * H / 3 | 0), '| bottom:', stat(fl, 2 * H / 3 | 0, H));
// horizontal-line score: flicker that is coherent along rows (row mean of signed 2nd difference, averaged over frames)
let rowScore = 0; for (let i = 1; i < n - 1; i++) { let s = 0; for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { const p = y * W + x; r += fr[i][p] - 0.5 * (fr[i - 1][p] + fr[i + 1][p]); } s += Math.abs(r / W); } rowScore += s / H; }
console.log(' row-coherent flicker:', (rowScore / (n - 2)).toFixed(4));
// global shift score: how much the whole frame jitters (mean |diff| between consecutive frames)
let gd = 0; for (let i = 1; i < n; i++) { let s = 0; for (let p = 0; p < W * H; p++) s += Math.abs(fr[i][p] - fr[i - 1][p]); gd += s / (W * H); }
console.log(' mean |frame diff|:', (gd / (n - 1)).toFixed(3));
const img = (a, g) => { const b = Buffer.alloc(W * H); for (let p = 0; p < W * H; p++) b[p] = Math.min(255, a[p] * g); return sharp(b, { raw: { width: W, height: H, channels: 1 } }).png(); };
await img(fl, +GAIN).toFile(path.join(dir, '_flick.png'));
await img(rg, +GAIN / 3).toFile(path.join(dir, '_range.png'));
