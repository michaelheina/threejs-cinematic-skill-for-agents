// The rider on a wheelless hoverbike racing across the plain towards the tower, raising a long plume of dust.
// Only in the opening of the trailer (0-14 s): a tiny speck in the super-wide shot, then the chase from behind with the
// flames of the thrusters. Everything is driven by trailer time, so seeking and looping always show the same frame.
import * as THREE from 'three';
import { U, patch, mulberry } from './core.js';
import { ATMO } from './glsl.js';

// ---- the path (shared with the trailer cameras) ----
export const BIKE_T0 = -9, BIKE_T1 = 14.5;        // the bike exists (and raises dust) in this window of trailer time
// it flies up the old dirt road from the south towards the tower, following its bends
const sm = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
export const roadX = (z) => { const p = -z, w = 1 - 0.88 * sm(-150, -420, p); return 2.6 + w * (4.2 * Math.sin(p * 0.043 + 0.6) + 2.0 * Math.sin(p * 0.11 + 2.0)) + 14 * (1 - w) * Math.sin(p * 0.0042 + 1.1) + p * 0.115; };
const roadDX = (p) => (roadX(-(p + 0.5)) - roadX(-(p - 0.5)));          // dx/dp, numerically
const roadDDX = (p) => (roadX(-(p + 2)) - 2 * roadX(-p) + roadX(-(p - 2))) / 4;
export const BIKE_V = 48;
export function bikeAt(T, heightAt, out = {}) {
  const z = 1250 - BIKE_V * T, p = -z, x = roadX(z);
  const dx = BIKE_V * roadDX(p), dz = -BIKE_V, ddx = BIKE_V * BIKE_V * roadDDX(p);
  // hover over a smoothed ground: averaged (gaussian) along ~120 m of road, so small bumps never jerk the bike (or the chase camera)
  // (smoothed on a fixed 5 m grid along the road and interpolated, so the samples never slide over the bumps)
  const node = (zn) => { let g = 0, ws = 0; for (let k = -12; k <= 12; k++) { const zz = zn + k * 5, w = Math.exp(-(k * k) / 40); g += heightAt(roadX(zz), zz) * w; ws += w; } return g / ws; };
  const z0 = Math.floor(z / 5) * 5, t = (z - z0) / 5, p0 = node(z0 - 5), p1 = node(z0), p2 = node(z0 + 5), p3 = node(z0 + 10);
  const g = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);   // Catmull-Rom: smooth slope too
  out.x = x; out.z = z; out.ground = g; out.y = g + 1.15 + 0.035 * Math.sin(T * 2.1) + 0.015 * Math.sin(T * 3.7);
  const l = Math.hypot(dx, dz); out.dx = dx / l; out.dz = dz / l;
  out.roll = Math.max(-0.2, Math.min(0.2, ddx * 0.01)) + 0.015 * Math.sin(T * 1.3); out.pitch = 0.035 + 0.006 * Math.sin(T * 1.7);
  return out;
}

function puffTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = mulberry(21);
  const img = x.createImageData(128, 128);
  // soft round puff broken up by a few octaves of value noise, so overlapping puffs read as billowing dust, not discs
  const N = 16, grid = []; for (let i = 0; i < N * N * 3; i++) grid.push(r());
  const vn = (u, v, o) => { const s = N >> o, fu = u * s, fv = v * s, i = Math.floor(fu), j = Math.floor(fv), a = fu - i, b = fv - j, w = (p, q) => grid[(((q % s) + s) % s) * N + (((p % s) + s) % s) + o * N * N];
    const sa = a * a * (3 - 2 * a), sb = b * b * (3 - 2 * b); return (w(i, j) * (1 - sa) + w(i + 1, j) * sa) * (1 - sb) + (w(i, j + 1) * (1 - sa) + w(i + 1, j + 1) * sa) * sb; };
  for (let y = 0; y < 128; y++) for (let xx = 0; xx < 128; xx++) {
    const u = xx / 128, v = y / 128, d = Math.hypot(u - 0.5, v - 0.5) * 2;
    const n = 0.55 * vn(u, v, 2) + 0.3 * vn(u, v, 1) + 0.15 * vn(u, v, 0);
    const a = Math.max(0, 1 - d * (0.85 + 0.5 * n)) ; const al = Math.pow(a, 1.6) * (0.65 + 0.7 * n);
    const k = (y * 128 + xx) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.min(255, al * 255);
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
}

// ---- procedural surface maps (built once at start): fabric weave, hull panels, grime ----
function noise2(seed) {
  const R = mulberry(seed), P = new Float32Array(64 * 64); for (let i = 0; i < P.length; i++) P[i] = R();
  const g = (x, y) => P[((y & 63) << 6) | (x & 63)];
  return (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return (g(xi, yi) * (1 - u) + g(xi + 1, yi) * u) * (1 - v) + (g(xi, yi + 1) * (1 - u) + g(xi + 1, yi + 1) * u) * v; };
}
const fbm = (nz, x, y, o = 4) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < o; i++) { s += a * nz(x * f, y * f); a *= 0.5; f *= 2; } return s; };
function dataTex(n, fill, srgb) {
  const d = new Uint8Array(n * n * 4); fill(d);
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}
// returns { map, rough, normal } from per-texel functions h (height), c (rgb 0..1 multiplier), r (roughness 0..1)
function surface(n, h, c, r, bump) {
  const H = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) H[y * n + x] = h(x / n, y / n);
  const map = dataTex(n, (d) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = (y * n + x) * 4, v = c(x / n, y / n, H[y * n + x]); d[k] = v[0] * 255; d[k + 1] = v[1] * 255; d[k + 2] = v[2] * 255; d[k + 3] = 255; } }, true);
  const rough = dataTex(n, (d) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = (y * n + x) * 4, v = r(x / n, y / n, H[y * n + x]) * 255; d[k] = d[k + 1] = d[k + 2] = v; d[k + 3] = 255; } });
  const normal = dataTex(n, (d) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = (y * n + x) * 4, l = H[y * n + (x + n - 1) % n], rr = H[y * n + (x + 1) % n], u = H[((y + n - 1) % n) * n + x], dn = H[((y + 1) % n) * n + x];
    let nx = (l - rr) * bump, ny = (u - dn) * bump, nz = 1; const il = 1 / Math.hypot(nx, ny, nz); d[k] = (nx * il * 0.5 + 0.5) * 255; d[k + 1] = (ny * il * 0.5 + 0.5) * 255; d[k + 2] = (nz * il * 0.5 + 0.5) * 255; d[k + 3] = 255; } });
  return { map, rough, normal };
}
function makeSurfaces() {
  const nz = noise2(11), nz2 = noise2(23), R = mulberry(77);
  const sm01 = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // fabric: fine twill weave + soft creases + dust in the folds
  const fabric = surface(256,
    (u, v) => 0.03 * Math.sin((u * 48 + v * 48) * Math.PI) * Math.sin(v * 48 * Math.PI) + 1.4 * fbm(nz, u * 6, v * 2.5, 3) + 0.35 * fbm(nz2, u * 16, v * 7, 2),
    (u, v, h) => { const d = sm01(0.55, 0.95, fbm(nz2, u * 5, v * 5, 3) + 0.25 * (1 - h)), s = 0.93 + 0.07 * fbm(nz, u * 30, v * 30, 2); return [s * (1 - 0.22 * d), s * (1 - 0.26 * d), s * (1 - 0.33 * d)]; },
    (u, v, h) => 0.82 + 0.15 * fbm(nz2, u * 8, v * 8, 2), 2.2);
  // painted armour / helmet shell: scuffs, chips and dust
  const shell = surface(256,
    (u, v) => 0.25 * fbm(nz, u * 14, v * 14, 3),
    (u, v) => { const d = sm01(0.5, 0.9, fbm(nz2, u * 4, v * 4, 4)), ch = fbm(nz, u * 40, v * 40, 2) > 0.74 ? 0.55 : 1; return [ch * (1 - 0.18 * d), ch * (1 - 0.22 * d), ch * (1 - 0.3 * d)]; },
    (u, v) => 0.28 + 0.3 * sm01(0.45, 0.9, fbm(nz2, u * 4, v * 4, 4)) + 0.12 * fbm(nz, u * 50, v * 50, 2), 1.2);
  // hull (lathe uv: u around, 0 = belly; v along, 0 = nose): panel seams, rivets, soot toward the tail, dust on the belly
  const seamsV = [0.16, 0.3, 0.47, 0.6, 0.78], seamsU = [0.125, 0.375, 0.625, 0.875];
  const hatches = []; for (let i = 0; i < 7; i++) hatches.push([0.2 + R() * 0.6, 0.2 + R() * 0.55, 0.03 + R() * 0.05, 0.03 + R() * 0.06]);
  const scratch = []; for (let i = 0; i < 90; i++) scratch.push([R(), R(), (R() - 0.5) * 0.08, (R() - 0.5) * 0.02]);
  const seam = (u, v) => { let s = 0; for (const a of seamsV) s = Math.max(s, 1 - Math.min(1, Math.abs(v - a) * 420)); for (const a of seamsU) if (v > 0.16 && v < 0.78) s = Math.max(s, 1 - Math.min(1, Math.abs(u - a) * 600));
    for (const [cu, cv, w, hh] of hatches) { const du = Math.abs(u - cu) - w, dv = Math.abs(v - cv) - hh; if (Math.max(du, dv) < 0.0016 && Math.max(du, dv) > -0.0016) s = 1; } return s; };
  const rivet = (u, v) => { let s = 0; for (const a of seamsV) { const du = (u * 64) % 1 - 0.5, dv = (v - a - 0.012) * 512; s = Math.max(s, Math.max(0, 1 - (du * du + dv * dv * 0.02) * 30)); } return s; };
  const hull = surface(512,
    (u, v) => -1.0 * seam(u, v) + 0.6 * rivet(u, v) + 0.05 * fbm(nz, u * 40, v * 20, 2),
    (u, v, h) => { const belly = 0.5 + 0.5 * Math.cos(u * Math.PI * 2), dust = sm01(0.35, 0.95, belly * 0.8 + 0.4 * fbm(nz2, u * 6, v * 10, 4)), soot = sm01(0.62, 1.0, v) * (0.4 + 0.6 * fbm(nz, u * 10, v * 30, 3));
      let sc = 0; for (const [su, sv, du, dv] of scratch) { const t = Math.max(0, Math.min(1, ((u - su) * du + (v - sv) * dv) / (du * du + dv * dv + 1e-9))), ex = u - su - du * t, ey = v - sv - dv * t; if (ex * ex + ey * ey < 3e-7) sc = 1; }
      const s = 1 - 0.55 * seam(u, v); const k = s * (1 + 0.25 * sc);
      return [k * (1 - 0.28 * dust) * (1 - 0.55 * soot), k * (1 - 0.32 * dust) * (1 - 0.57 * soot), k * (1 - 0.4 * dust) * (1 - 0.6 * soot)]; },
    (u, v) => { const belly = 0.5 + 0.5 * Math.cos(u * Math.PI * 2); return 0.22 + 0.4 * sm01(0.4, 0.95, belly * 0.8 + 0.4 * fbm(nz2, u * 6, v * 10, 4)) + 0.12 * fbm(nz, u * 60, v * 30, 2); }, 3.0);
  return { fabric, shell, hull };
}

// a tapered capsule from a to b (radii r0 at a, r1 at b)
function limbGeo(len, r0, r1) {
  const pts = [], n = 6;
  for (let i = 0; i <= n; i++) { const t = -Math.PI / 2 + (i / n) * Math.PI / 2; pts.push(new THREE.Vector2(Math.max(1e-4, Math.cos(t) * r0), Math.sin(t) * r0)); }
  for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI / 2; pts.push(new THREE.Vector2(Math.max(1e-4, Math.cos(t) * r1), len + Math.sin(t) * r1)); }
  return new THREE.LatheGeometry(pts, 18);
}
function roundedBox(w, h, d, r, seg = 4) {
  const g = new THREE.BoxGeometry(w, h, d, seg * 2, seg * 2, seg * 2), p = g.attributes.position, v = new THREE.Vector3(), hw = w / 2 - r, hh = h / 2 - r, hd = d / 2 - r;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const c = new THREE.Vector3(Math.max(-hw, Math.min(hw, v.x)), Math.max(-hh, Math.min(hh, v.y)), Math.max(-hd, Math.min(hd, v.z))); const o = v.clone().sub(c); if (o.lengthSq() > 1e-12) o.setLength(r); p.setXYZ(i, c.x + o.x, c.y + o.y, c.z + o.z); }
  g.computeVertexNormals(); return g;
}

export function buildHoverbike(scene, heightAt) {
  const DBG = new URLSearchParams(location.search).get('bikedbg') || '';
  const root = new THREE.Group(); scene.add(root);
  const bike = new THREE.Group(); root.add(bike);           // local: forward +Z, up +Y
  const add = (geo, mat, parent = bike, cast = false) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m; };
  const std = (c, m, r, extra = {}) => patch(new THREE.MeshStandardMaterial({ color: c, metalness: m, roughness: r, ...extra }));
  const S = makeSurfaces();
  const tex = (s, rep) => { const o = {}; for (const k of ['map', 'rough', 'normal']) { o[k] = s[k].clone(); o[k].repeat.set(rep[0], rep[1]); o[k].needsUpdate = true; } return o; };
  const textured = (c, m, s, rep, nScale, extra = {}) => { const t = tex(s, rep); return std(c, m, 1.0, { map: t.map, roughnessMap: t.rough, normalMap: t.normal, normalScale: new THREE.Vector2(nScale, nScale), ...extra }); };
  const mHull = textured(0xc2b8a6, 0.5, S.hull, [1, 1], 1.1);
  const mSilver = textured(0xd9d2c4, 0.85, S.shell, [2, 2], 0.3), mSatin = textured(0xb9b2a6, 0.8, S.shell, [2, 3], 0.4);
  const mDark = std(0x26231f, 0.55, 0.55), mRubber = std(0x161514, 0.0, 0.9);
  const mBrass = std(0xb08d57, 0.9, 0.35);
  const mGlass = std(0x2c3a40, 0.6, 0.03, { envMapIntensity: 1.6 }), mFin = textured(0xece6da, 0.05, S.shell, [1.5, 1.5], 0.4);
  const mSuit = textured(0x57524c, 0.55, S.shell, [3, 3], 0.9), mHarness = textured(0x4a4036, 0.0, S.fabric, [3, 3], 0.6);
  const mArmor = textured(0xd9d0bf, 0.08, S.shell, [1, 1], 0.8), mHelm = textured(0xe2dacb, 0.08, S.shell, [1, 1], 0.6);
  const mVisor = std(0xc8963e, 1.0, 0.06, { envMapIntensity: 2.2 });
  const mGlow = (r, g, b) => patch(new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) }));
  const mRepulsor = mGlow(1.6, 2.4, 3.6), mAmber = mGlow(3.2, 1.6, 0.4), mRed = mGlow(4.0, 0.35, 0.2);
  const mScarf = textured(0x7e2219, 0.0, S.fabric, [2, 4], 1.2, { side: THREE.DoubleSide });
  { // the cape's hem is torn: alpha cut along a ragged edge, a few holes near it
    const nz = noise2(91), n = 128; const a = dataTex(n, (d) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / n, v = y / n, edge = 0.84 + 0.13 * fbm(nz, u * 11, 0.5, 4) - 0.06 * Math.abs(u - 0.5) - (fbm(nz, u * 37, 3.1, 2) > 0.62 ? 0.07 : 0);
      const hole = v > 0.62 && fbm(nz, u * 14, v * 14, 2) > 0.7; const k = (y * n + x) * 4, on = (1 - v) < edge && !hole ? 255 : 0; d[k] = d[k + 1] = d[k + 2] = on; d[k + 3] = 255; } });
    a.wrapS = a.wrapT = THREE.ClampToEdgeWrapping; mScarf.alphaMap = a; mScarf.alphaTest = 0.5; }
  const lathe = (pts, seg = 32) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0005), y)), seg);
  const along = (g) => { g.rotateX(Math.PI / 2); return g; };   // lathe/cylinder axis Y -> forward Z

  // ---- hull: a long silver capsule with a glass bubble nose, a brass nose ring, a dark belly and a chrome band ----
  const hull = along(lathe([[0, 1.62], [0.2, 1.58], [0.36, 1.44], [0.47, 1.18], [0.53, 0.8], [0.56, 0.3], [0.56, -0.2], [0.53, -0.7], [0.47, -1.1], [0.39, -1.42], [0.28, -1.62], [0, -1.7]], 64));
  hull.scale(1.22, 0.86, 0.95); add(hull, mHull, bike, true);
  const belly = along(lathe([[0, 1.1], [0.4, 0.95], [0.46, 0.2], [0.42, -0.9], [0, -1.2]], 32)); belly.scale(1.02, 0.45, 1); const bm = add(belly, mDark); bm.position.y = -0.18;
  const band = new THREE.TorusGeometry(0.565, 0.012, 6, 64); band.scale(1.22, 0.86, 1); const bnd = add(band, mDark); bnd.position.z = 0.32;
  const band2 = new THREE.TorusGeometry(0.53, 0.016, 8, 64); band2.scale(1.22, 0.86, 1); const bnd2 = add(band2, mSatin); bnd2.position.z = -0.72;
  { // rivets on both bands
    const rg = new THREE.SphereGeometry(0.011, 6, 4), N = 40, im = new THREE.InstancedMesh(rg, mBrass, N * 2), o = new THREE.Object3D();
    for (let i = 0; i < N * 2; i++) { const a = (i % N) / N * Math.PI * 2, r = i < N ? 0.575 : 0.548; o.position.set(Math.sin(a) * r * 1.22, Math.cos(a) * r * 0.86, i < N ? 0.3 : -0.74); o.updateMatrix(); im.setMatrixAt(i, o.matrix); }
    bike.add(im); }
  // a low armoured cowl ahead of the bars instead of a glass bubble, and bolted side armour plates
  const cowl = add(roundedBox(0.62, 0.2, 0.7, 0.08, 3), mSatin, bike, true); cowl.position.set(0, 0.36, 0.95); cowl.rotation.x = 0.16;
  const screen = add(roundedBox(0.5, 0.012, 0.32, 0.005, 1), mGlass); screen.position.set(0, 0.5, 0.78); screen.rotation.x = 0.55;
  for (const s of [-1, 1]) for (const [z, l] of [[0.55, 0.7], [-0.35, 0.9]]) { const pl = add(roundedBox(0.03, 0.26, l, 0.012, 2), mHull, bike, true); pl.position.set(s * 0.655, 0.06, z); pl.rotation.z = s * 0.18; }
  const nose = add(along(lathe([[0, 0.12], [0.12, 0.08], [0.16, 0], [0, -0.02]], 24)), mBrass); nose.position.z = 1.64;
  const lamp = add(new THREE.CircleGeometry(0.06, 16), mGlow(3, 2.6, 2.0)); lamp.position.set(0, -0.05, 1.77);
  // side intakes with grille rings
  for (const s of [-1, 1]) {
    const pod = add(along(new THREE.CylinderGeometry(0.11, 0.13, 0.7, 24)), mSatin); pod.position.set(s * 0.55, -0.04, 0.35);
    for (let k = 0; k < 4; k++) { const r = add(new THREE.TorusGeometry(0.115, 0.008, 6, 24), mDark); r.position.set(s * 0.55, -0.04, 0.62 - k * 0.04); }
    const mouth = add(new THREE.CircleGeometry(0.1, 20), mDark); mouth.position.set(s * 0.55, -0.04, 0.705);
    // footrest: a ribbed plate out on the flank, where the boots sit
    const peg = add(roundedBox(0.2, 0.035, 0.34, 0.012, 2), mDark); peg.position.set(s * 0.66, -0.13, -0.24);
    for (let k = 0; k < 4; k++) { const rb = add(new THREE.BoxGeometry(0.18, 0.012, 0.018), mRubber); rb.position.set(s * 0.66, -0.105, -0.36 + k * 0.08); }
    const strut = add(new THREE.CylinderGeometry(0.018, 0.018, 0.2, 8), mSatin); strut.rotation.z = Math.PI / 2; strut.position.set(s * 0.55, -0.13, -0.24);
  }
  // swept fins on the tail, like a rocket's (one tall on top, two smaller canted out)
  const finShape = new THREE.Shape(); finShape.moveTo(0, 0); finShape.lineTo(0.55, 0); finShape.quadraticCurveTo(0.2, 0.25, -0.12, 0.62); finShape.lineTo(-0.2, 0.6); finShape.quadraticCurveTo(-0.08, 0.3, 0, 0);
  const finG = new THREE.ExtrudeGeometry(finShape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2 }); finG.translate(0, 0, -0.0175); finG.rotateY(-Math.PI / 2);
  for (const [x, y, rz, sc] of [[-0.38, 0.1, 1.2, 0.42], [0.38, 0.1, -1.2, 0.42]]) { const f = add(finG, mFin, bike, true); f.position.set(x, y, -1.0); f.rotation.z = rz; f.scale.setScalar(sc); }   // two short stabilisers low on the flanks
  // whip antenna on the top fin with a blinking tip, and a red tail light
  const antTip = { visible: false };
  const tail = add(new THREE.CircleGeometry(0.035, 16), mGlow(1.4, 0.12, 0.06)); tail.rotation.y = Math.PI; tail.position.set(0, 0.06, -1.705);
  // handlebar with grips
  const bar = add(new THREE.CylinderGeometry(0.018, 0.018, 0.62, 10), mDark); bar.rotation.z = Math.PI / 2; bar.position.set(0, 0.42, 0.52);
  const stem = add(new THREE.CylinderGeometry(0.025, 0.03, 0.22, 10), mDark); stem.position.set(0, 0.33, 0.5); stem.rotation.x = 0.4;
  for (const s of [-1, 1]) { const gr = add(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 10), mRubber); gr.rotation.z = Math.PI / 2; gr.position.set(s * 0.27, 0.42, 0.52); }
  // thrusters: two nacelles under the tail; heat-blued bells with outer petals, a centre spike in a glowing throat
  const nozzles = [];
  const bellG = along(lathe([[0.15, 0.0], [0.17, -0.08], [0.2, -0.2], [0.215, -0.28], [0.2, -0.29], [0.185, -0.22], [0.165, -0.1], [0.15, -0.02]], 32));
  { const p = bellG.attributes.position, c = new Float32Array(p.count * 3), A = new THREE.Color(0xb9a890), B = new THREE.Color(0xa0703a), C = new THREE.Color(0x4a4a78), t = new THREE.Color();
    for (let i = 0; i < p.count; i++) { const z = -p.getZ(i) / 0.29; t.copy(A).lerp(B, Math.min(1, z * 1.6)); if (z > 0.55) t.lerp(C, (z - 0.55) / 0.45); c.set([t.r, t.g, t.b], i * 3); } bellG.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
  const mBell = std(0xffffff, 0.92, 0.32, { vertexColors: true });
  const throatMat = new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform float uT; varying vec2 vUv; void main(){ float r = length(vUv - 0.5)*2.0; float f = 0.9 + 0.1*sin(uT*53.0 + r*20.0);
      vec3 c = mix(vec3(2.6, 2.9, 3.4), vec3(2.4, 1.0, 0.28), smoothstep(0.15, 0.55, r)); c = mix(c, vec3(0.35, 0.1, 0.03), smoothstep(0.7, 1.0, r)); gl_FragColor = vec4(c*f, 1.0); }` });
  const petalG = new THREE.BoxGeometry(0.05, 0.008, 0.16); petalG.translate(0, 0, -0.08);
  for (const s of [-1, 1]) {
    const EX = s * 0.44, EY = -0.02, K = 1.55;
    const nac = add(along(lathe([[0, 0.55], [0.12, 0.5], [0.17, 0.3], [0.18, -0.3], [0.16, -0.45], [0.15, -0.5]], 32)), mHull, bike, true); nac.scale.set(K, K, 0.9); nac.position.set(EX, EY, -1.05);
    for (const z of [-0.8, -1.25]) { const r = add(new THREE.TorusGeometry(0.175, 0.014, 6, 32), mDark); r.scale.setScalar(K); r.position.set(EX, EY, z); }
    const bell = add(bellG, mBell); bell.scale.setScalar(K); bell.position.set(EX, EY, -1.5);
    const throat = add(new THREE.CircleGeometry(0.152 * K, 28), throatMat); throat.rotation.y = Math.PI; throat.position.set(EX, EY, -1.55);
    const spike = add(along(lathe([[0.05, 0], [0.045, -0.05], [0.0, -0.13]], 16)), mDark); spike.scale.setScalar(K); spike.position.set(EX, EY, -1.55);
    for (let k = 0; k < 0; k++) { const a = k / 14 * Math.PI * 2, pt = add(petalG, mDark); pt.scale.setScalar(K); pt.position.set(EX + Math.sin(a) * 0.205 * K, EY + Math.cos(a) * 0.205 * K, -1.87); pt.rotation.set(0, 0, -a, 'ZXY'); pt.rotateX(0.14); }
    nozzles.push(new THREE.Vector3(EX, EY, -1.73));
  }
  for (const z of [0.7, -0.6]) { const rp = add(new THREE.CircleGeometry(0.2, 24), mRepulsor); rp.rotation.x = Math.PI / 2; rp.position.set(0, -0.31, z); const rr = add(new THREE.TorusGeometry(0.21, 0.02, 6, 24), mDark); rr.rotation.x = Math.PI / 2; rr.position.set(0, -0.3, z); }

  // ---- rider: crouched over the bars in a cream pressure suit with armour plates, life-support pack, gold-visored helmet ----
  const rider = new THREE.Group(); bike.add(rider); rider.position.set(0, 0.1, -0.22); rider.scale.setScalar(1.22);
  const V = (x, y, z) => new THREE.Vector3(x, y, z), Yup = V(0, 1, 0);
  const limb = (a, b, r0, r1, mat) => { const d = b.clone().sub(a), m = add(limbGeo(d.length(), r0, r1), mat, rider, true); m.position.copy(a); m.quaternion.setFromUnitVectors(Yup, d.normalize()); return m; };
  const shellCap = (r, mat, pos, dir, sx = 1, sy = 1, sz = 1, frac = 0.5) => { const m = add(new THREE.SphereGeometry(r, 20, 10, 0, Math.PI * 2, 0, Math.PI * frac), mat, rider, true); m.position.copy(pos); m.quaternion.setFromUnitVectors(Yup, dir.clone().normalize()); m.scale.set(sx, sy, sz); return m; };
  // torso: an egg along the spine (pelvis -> chest), wider at the chest
  const pelvis = V(0, 0.2, -0.1), chest = V(0, 0.56, 0.2), spine = chest.clone().sub(pelvis), sLen = spine.length(), sDir = spine.clone().normalize();
  { const g = new THREE.SphereGeometry(1, 28, 20), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = y * 0.5 + 0.5, w = 0.15 + 0.06 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.85), dp = 0.12 + 0.025 * t; p.setXYZ(i, x * w, y * sLen * 0.56, z * dp); }
    g.computeVertexNormals(); const m = add(g, mSuit, rider, true); m.position.copy(pelvis).addScaledVector(spine, 0.5); m.quaternion.setFromUnitVectors(Yup, sDir); }
  const hips = add(new THREE.SphereGeometry(0.16, 20, 14), mSuit, rider, true); hips.scale.set(1.15, 0.85, 1.0); hips.position.copy(pelvis);
  const belt = add(new THREE.TorusGeometry(0.15, 0.022, 8, 28), mHarness, rider); belt.position.copy(pelvis).addScaledVector(sDir, 0.1); belt.quaternion.setFromUnitVectors(V(0, 0, 1), sDir); belt.scale.set(1.12, 0.85, 1);
  // chest plate and the back plate the pack hangs from
  const back = V(0, sDir.z, -sDir.y);                                 // the back's outward normal (perpendicular to the spine, up and behind)
  shellCap(0.2, mArmor, chest.clone().addScaledVector(sDir, -0.12).addScaledVector(back, -0.06), back.clone().negate(), 1.0, 0.45, 0.8, 0.4);
  // life-support pack: rounded case, twin tanks, vent grille, status lights, a hose to the helmet
  const pack = new THREE.Group(); rider.add(pack); pack.position.copy(pelvis).addScaledVector(spine, 0.6).addScaledVector(back, 0.2); pack.quaternion.setFromUnitVectors(Yup, sDir);
  { const pa = (g, m, x, y, z) => { const o = add(g, m, pack, true); o.position.set(x, y, z); return o; };
    // pack's local -z faces the back normal after this rotation? compute: local z after the spine rotation points along (0,-sDir.z... ) -> use a flip so the outer face is +z
    pack.rotateY(Math.PI); pack.visible = false;   // no pack: the cape lies straight on the back
    pa(roundedBox(0.3, 0.32, 0.1, 0.045, 3), mArmor, 0, -0.03, -0.02);
    for (const s of [-1, 1]) pa(roundedBox(0.09, 0.26, 0.05, 0.02, 2), mSatin, s * 0.09, -0.03, 0.06);   // flush cooling fins, nothing standing proud
    for (let k = 0; k < 5; k++) pa(new THREE.BoxGeometry(0.07, 0.012, 0.02), mDark, 0, -0.1 + k * 0.03, 0.08);
    pa(new THREE.BoxGeometry(0.05, 0.016, 0.012), mAmber, 0, 0.12, 0.081); pa(new THREE.BoxGeometry(0.016, 0.016, 0.012), mRed, 0.04, 0.12, 0.081);
    }
  // shoulders, arms to the grips (gloves wrap the bar), elbow pads, cuffs
  const helmC = V(0, 0.75, 0.37);
  for (const s of [-1, 1]) {
    const sh = V(s * 0.2, 0.555, 0.17), el = V(s * 0.29, 0.41, 0.38), wr = V(s * 0.228, 0.29, 0.56), hand = V(s * 0.222, 0.262, 0.607);
    limb(sh, el, 0.066, 0.056, mSuit); limb(el, wr, 0.054, 0.043, mSuit);
    shellCap(0.105, mArmor, sh.clone().add(V(s * 0.02, 0.02, -0.01)), V(s * 0.8, 0.6, -0.1), 1, 0.85, 1.05, 0.48);
    shellCap(0.062, mArmor, el.clone().add(V(s * 0.012, -0.01, -0.012)), V(s * 0.4, -0.5, -0.6), 1, 0.7, 1, 0.5);
    const cuff = add(new THREE.TorusGeometry(0.046, 0.014, 8, 16), mHarness, rider); cuff.position.copy(wr); cuff.quaternion.setFromUnitVectors(V(0, 0, 1), wr.clone().sub(el).normalize());
    const glove = add(roundedBox(0.075, 0.065, 0.1, 0.028, 3), mHarness, rider, true); glove.position.copy(hand); glove.rotation.set(-0.5, 0, 0);
    // legs straddle the hull: thigh along the flank, knee pad, shin down to the footrest, boot
    const hp = V(s * 0.115, 0.19, -0.08), kn = V(s * 0.36, 0.2, 0.25), an = V(s * 0.5, -0.09, 0.02);
    limb(hp, kn, 0.095, 0.072, mSuit); limb(kn, an, 0.068, 0.052, mSuit);
    shellCap(0.08, mArmor, kn.clone().add(V(s * 0.02, 0.01, 0.03)), V(s * 0.45, 0.25, 0.85), 1, 0.7, 1, 0.5);
    const shinG = add(new THREE.SphereGeometry(0.075, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.42), mArmor, rider, true); shinG.position.copy(kn).lerp(an, 0.5).add(V(s * 0.02, 0.0, 0.035)); shinG.quaternion.setFromUnitVectors(Yup, V(s * 0.3, 0.3, 0.9).normalize()); shinG.scale.set(0.9, 0.5, 1.9);
    const boot = add(roundedBox(0.11, 0.11, 0.24, 0.04, 3), mHarness, rider, true); boot.position.set(s * 0.515, -0.165, 0.03); boot.rotation.set(0.05, 0, 0);
    const sole = add(roundedBox(0.115, 0.03, 0.25, 0.012, 2), mRubber, rider); sole.position.set(s * 0.515, -0.225, 0.035);
    // shoulder straps over the chest to the pack
    const strap = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(s * 0.1, 0.43, -0.02), V(s * 0.17, 0.6, 0.08), V(s * 0.15, 0.55, 0.27), V(s * 0.1, 0.42, 0.33)]), 16, 0.016, 6); add(strap, mHarness, rider);
  }
  // detail: red accent bands on the arms and thighs (matching the cape), belt pouches, mission patches, knee straps
  const mAccent = textured(0x9c2a1e, 0.0, S.fabric, [2, 2], 0.6);
  for (const s of [-1, 1]) {
    const sh = V(s * 0.2, 0.555, 0.17), el = V(s * 0.29, 0.41, 0.38), hp = V(s * 0.115, 0.19, -0.08), kn = V(s * 0.36, 0.2, 0.25), an = V(s * 0.5, -0.09, 0.02);
    const band = (a, b, t, r, m) => { const o = add(new THREE.TorusGeometry(r, 0.012, 6, 20), m, rider); o.position.copy(a).lerp(b, t); o.quaternion.setFromUnitVectors(V(0, 0, 1), b.clone().sub(a).normalize()); return o; };
     band(kn, an, 0.18, 0.066, mHarness); band(kn, an, 0.78, 0.054, mHarness);
    const patchD = add(new THREE.CylinderGeometry(0.035, 0.035, 0.006, 20), mGlow(0.55, 0.42, 0.2), rider); patchD.position.copy(sh).add(V(s * 0.085, -0.05, 0.02)); patchD.quaternion.setFromUnitVectors(Yup, V(s, -0.2, 0.15).normalize());
    for (const t of [0.15, 0.55]) { const pch = add(roundedBox(0.07, 0.08, 0.05, 0.018, 2), mHarness, rider, true); const ang = s * (0.9 + t); pch.position.copy(pelvis).addScaledVector(sDir, 0.1).add(V(Math.sin(ang) * 0.17, -Math.cos(ang) * 0.02, Math.cos(ang) * 0.07 - 0.03)); pch.quaternion.setFromUnitVectors(Yup, sDir); }
  }
  // neck, collar ring, helmet with a raised crest, side lamps and a wide gold visor
  limb(V(0, 0.56, 0.22), V(0, 0.66, 0.31), 0.065, 0.06, mHarness);
  const collar = add(new THREE.TorusGeometry(0.105, 0.024, 10, 28), mBrass, rider); collar.position.set(0, 0.645, 0.3); collar.rotation.x = Math.PI / 2 - 0.75;
  const helm = add(new THREE.SphereGeometry(0.158, 36, 26), mHelm, rider, true); helm.scale.set(0.86, 0.9, 0.98); helm.position.copy(helmC);
  const visor = add(new THREE.SphereGeometry(0.162, 36, 18, Math.PI * 0.5 - 1.05, 2.1, 0.62, 1.05), mVisor, rider); visor.scale.copy(helm.scale); visor.position.copy(helmC);
  const vrim = add(new THREE.SphereGeometry(0.164, 36, 4, Math.PI * 0.5 - 1.1, 2.2, 0.58, 0.05), mHarness, rider); vrim.scale.copy(helm.scale); vrim.position.copy(helmC);
  
  for (const s of [-1, 1]) { const lb = add(new THREE.CylinderGeometry(0.028, 0.03, 0.05, 14), mSatin, rider); lb.rotation.z = Math.PI / 2; lb.position.copy(helmC).add(V(s * 0.135, 0.02, 0.0));
    const ln = add(new THREE.CircleGeometry(0.02, 12), mGlow(2.8, 2.5, 2.1), rider); ln.position.copy(helmC).add(V(s * 0.135, 0.02, 0.03)); }
  // red cape from the shoulders, streaming back over the pack and the tail; ragged hem (alpha), widening toward it
  const scarves = [];
  for (const [w0, w1, len, ox, oy, oz] of [[0.4, 0.78, 1.85, 0, 0.72, 0.16]]) {
    const g = new THREE.PlaneGeometry(1, len, 16, 52); g.translate(0, -len / 2, 0);
    { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const v = -p.getY(i) / len; p.setX(i, p.getX(i) * (w0 + (w1 - w0) * v)); } }
    g.rotateX(Math.PI / 2);
    const m = add(g, mScarf, rider, true); m.position.set(ox, oy, oz); m.rotation.x = -0.16;
    scarves.push({ g, base: g.attributes.position.array.slice(), len, w: Math.max(w0, w1) });
  }

  // flames: a raymarched afterburner plume inside a bounding cylinder per nozzle — turbulent blue-violet shear layer,
  // white-hot standing Mach diamonds with orange tips, thin oblique shock chevrons, orange throat spill.
  // Emission model ported from glsl-studies vfx_realistic/09 "jet afterburner mach diamonds" (gokayfem, MIT;
  // value-noise hashes after David Hoskins "Hash without Sine", MIT).
  const FB_R = 0.30, FB_L = 2.45;
  const flameMat = new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uK: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
    vertexShader: `varying vec3 vL; varying vec3 vCamL;
      void main(){ vL = position; vCamL = (inverse(modelMatrix)*vec4(cameraPosition, 1.0)).xyz; gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.0); }`,
    fragmentShader: `uniform float uT, uK; varying vec3 vL; varying vec3 vCamL;
      const float RB = ${FB_R.toFixed(3)}, LB = ${FB_L.toFixed(3)};
      const float KAX = 2.85/2.25, KR = 0.36/0.155;          // metres -> study units along / across the jet
      const float X_EXIT = -0.46, Y_NOZZLE = 0.05, R_EXIT = 0.36, TAU = 6.28318530718;
      float hash13(vec3 p3){ p3 = fract(p3*0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y)*p3.z); }
      float vnoise3(vec3 p){ vec3 i = floor(p), f = fract(p), u = f*f*(3.0 - 2.0*f);
        float a = mix(hash13(i), hash13(i + vec3(1,0,0)), u.x), b = mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), u.x);
        float c = mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), u.x), d = mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), u.x);
        return mix(mix(a, b, u.y), mix(c, d, u.y), u.z); }
      float fbm3(vec3 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; ++i) { v += a*vnoise3(p); p = p*2.04 + vec3(13.7, 29.3, 7.1); a *= 0.48; } return v; }
      vec3 jet(vec3 p, float t){
        const float iris = 0.5;
        float dx = p.x - (X_EXIT - 0.05); if (dx < 0.0 || dx > 2.85) return vec3(0.0);
        vec2 pyz = vec2(p.y - Y_NOZZLE, p.z); float r = length(pyz), ang = atan(pyz.y, pyz.x);
        float throttle = mix(0.95, 1.16, iris)*(1.0 + 0.022*sin(t*15.0) + 0.015*sin(t*29.0 + 1.2));
        float cellLen = 0.44*mix(1.0, 1.06, iris)*(1.0 + 0.03*sin(t*TAU/3.0));
        float phase = dx/cellLen + 0.025*dx*dx, cellIdx = floor(phase), u = fract(phase);
        float rExit = R_EXIT*(0.94 + 0.04*iris);
        float rJet = rExit*mix(1.0, 0.84, clamp(dx/2.6, 0.0, 1.0))*(1.0 + 0.025*sin(u*TAU)*exp(-dx*0.5));
        float rShear = rJet*(1.04 + 0.22*pow(clamp(dx/2.4, 0.0, 1.0), 1.05)); if (r > rShear*1.45) return vec3(0.0);
        float nLow = fbm3(vec3(p.x*2.2 - t*9.5, pyz.x*5.2, pyz.y*5.2));
        float nHigh = fbm3(vec3(p.x*5.4 - t*19.0, pyz.x*11.5 + (nLow - 0.5)*1.8, pyz.y*11.5 + (nLow - 0.5)*1.8));
        float turb = nLow*0.58 + nHigh*0.42, edgeWarp = (turb - 0.48)*0.20*smoothstep(0.0, 0.45, dx);
        float slip = 0.5 + 0.5*sin(ang*16.0 + nLow*2.6);
        float entryFade = smoothstep(0.0, 0.05, dx), env = entryFade*exp(-pow(max(dx - 0.30, 0.0)/(2.25*mix(1.0, 1.10, iris)), 1.95));
        float cellFade = exp(-cellIdx*0.22)*smoothstep(5.3, 4.0, cellIdx), flick = 0.94 + 0.06*sin(t*33.0 + cellIdx*2.3)*cos(t*21.0 - cellIdx*1.7);
        float du = u - 0.50, axS = du < 0.0 ? 0.135 : 0.215, radCore = mix(0.115, 0.082, clamp(cellIdx/4.2, 0.0, 1.0));
        float dD = abs(du)/axS + r/(radCore*(1.0 + 0.07*(nHigh - 0.5)));
        float core = exp(-pow(dD*1.65, 2.3))*cellFade*flick, disk = exp(-pow(du/0.042, 2.0) - pow(r/(radCore*0.48), 2.0))*cellFade*flick;
        float dTip = abs(u - 0.535)/0.155 + r/(radCore*0.92), tip = exp(-pow(dTip*1.25, 1.9))*cellFade*(0.88 + 0.28*smoothstep(0.0, 2.5, cellIdx));
        float rCone = mix(radCore*0.45, rJet*0.86, clamp(abs(du)*2.15, 0.0, 1.0));
        float cone = exp(-pow((r - rCone)/(0.015 + 0.005*cellIdx), 2.0))*smoothstep(rJet*0.96, rJet*0.52, r)*cellFade*entryFade;
        float rN = r/max(rShear + edgeWarp, 0.05);
        float shear = (exp(-pow((rN - 0.78)/0.28, 2.0))*0.92 + exp(-pow(rN, 2.4))*0.28)*(0.42 + 0.88*smoothstep(0.26, 0.80, turb))*env;
        shear *= mix(0.76 + 0.36*slip, 1.0, clamp(dx/1.4, 0.0, 1.0));
        float streams = exp(-pow(r/(rJet*0.78), 2.6))*(0.45 + 0.55*slip)*env*0.42;
        float spill = exp(-dx*6.5)*exp(-pow(r/(rExit*0.88), 2.8))*smoothstep(-0.04, 0.03, dx);
        vec3 cBlue = vec3(0.12, 0.44, 1.00), cViolet = vec3(0.52, 0.18, 0.98), cCyan = vec3(0.48, 0.80, 1.00), cWhite = vec3(1.00, 0.97, 0.92), cOrange = vec3(1.00, 0.48, 0.07);
        vec3 shearCol = mix(cBlue, cViolet, clamp(smoothstep(0.25, 1.75, dx)*0.68 + 0.32*smoothstep(0.60, 1.10, rN), 0.0, 1.0));
        vec3 e = shearCol*shear*0.92 + mix(cBlue, cCyan, 0.5)*streams*0.48 + mix(cCyan, cViolet, 0.25)*cone*1.45 + cWhite*(core*3.2 + disk*3.8) + cOrange*tip*2.5 + cOrange*spill*2.1;
        return e*throttle;
      }
      void main(){
        vec3 ro = vCamL, rd = normalize(vL - vCamL);
        float a = dot(rd.xz, rd.xz), b = dot(ro.xz, rd.xz), c = dot(ro.xz, ro.xz) - RB*RB, t0 = -1e5, t1 = 1e5;
        if (a > 1e-7) { float h = b*b - a*c; if (h < 0.0) discard; h = sqrt(h); t0 = (-b - h)/a; t1 = (-b + h)/a; }
        float ya = (0.0 - ro.y)/rd.y, yb = (-LB - ro.y)/rd.y;
        t0 = max(max(t0, min(ya, yb)), 0.0); t1 = min(t1, max(ya, yb)); if (t1 <= t0) discard;
        const int N = 36; float ds = (t1 - t0)/float(N), j = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        vec3 acc = vec3(0.0);
        for (int i = 0; i < N; i++) { vec3 p = ro + rd*(t0 + (float(i) + j)*ds);
          acc += jet(vec3(X_EXIT - 0.05 + (-p.y)*KAX, Y_NOZZLE + p.x*KR, p.z*KR), uT); }
        gl_FragColor = vec4(acc*ds*KR*uK, 1.0);
      }`,
  });
  const flames = [];
  for (const p of nozzles) {
    const g = new THREE.CylinderGeometry(FB_R, FB_R, FB_L, 28, 1, false); g.translate(0, -FB_L / 2, 0);   // axis from the nozzle (y 0) back to y -FB_L
    const m = new THREE.Mesh(g, flameMat); m.rotation.x = Math.PI / 2; m.position.copy(p); m.scale.setScalar(1.45); m.frustumCulled = false; m.renderOrder = 10; m.id2 = flames.length;
    if (!DBG.includes('f')) bike.add(m); flames.push(m);
  }

  // soft contact shadow under the bike (it is far outside the shadow map)
  const sc = document.createElement('canvas'); sc.width = sc.height = 64; { const x = sc.getContext('2d'), gr = x.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); }
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 4.2), new THREE.ShaderMaterial({ uniforms: { tS: { value: new THREE.CanvasTexture(sc) } }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: 'uniform sampler2D tS; varying vec2 vUv; void main(){ gl_FragColor = vec4(0.0, 0.0, 0.0, texture2D(tS, vUv).a); }' }));
  shadow.rotation.x = -Math.PI / 2; if (!DBG.includes('s')) root.add(shadow);

  // dust: puffs spawned behind the bike along its (deterministic) path, drifting downwind and growing
  const R = mulberry(4242), NT = 2800, NS = 2500, NR = 1000, N = NT + NS + NR, W = [0.94, 0.34];   // NR: ground-effect ring blown out sideways from under the hull
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const aSpawn = new Float32Array(N * 4), aVel = new Float32Array(N * 4), aRnd = new Float32Array(N * 4), tmp = {};
  for (let i = NT + NS; i < N; i++) {      // ring: the hover fan pushes the dust out flat along the ground, in every direction
    const k = i - NT - NS, ts = BIKE_T0 + (BIKE_T1 - BIKE_T0) * (k + R() * 0.8) / NR;
    bikeAt(ts, heightAt, tmp);
    const ang = R() * 6.2832, ux = Math.cos(ang), uz = Math.sin(ang), r0 = 0.4 + R() * 0.8;
    const x = tmp.x + ux * r0 - tmp.dx * (R() * 1.5 - 0.3), z = tmp.z + uz * r0 - tmp.dz * (R() * 1.5 - 0.3);
    aSpawn.set([x, heightAt(x, z) + 0.06 + R() * 0.18, z, ts], i * 4);
    const out = 9 + R() * 9, drag = 22 + R() * 14;
    aVel.set([ux * out + tmp.dx * drag, 0.15 + R() * 0.5, uz * out + tmp.dz * drag, 0.7 + R() * 0.7], i * 4);
    aRnd.set([R(), R(), 0.3 + R() * 0.35, 1.1 + R() * 1.4], i * 4);
  }
  for (let i = 0; i < NT + NS; i++) {
    const spray = i >= NT, k = spray ? i - NT : i, n = spray ? NS : NT;   // spray: short-lived dust boiling right under the tail
    const ts = BIKE_T0 + (BIKE_T1 - BIKE_T0) * (k + R() * 0.8) / n;
    bikeAt(ts, heightAt, tmp);
    const side = (R() - 0.5) * 2, sx = -tmp.dz, sz = tmp.dx, back = spray ? -0.6 + R() * 3.0 : 1.8 + R() * 1.6;
    const x = tmp.x - tmp.dx * back + sx * side * 0.9, z = tmp.z - tmp.dz * back + sz * side * 0.9;
    aSpawn.set([x, heightAt(x, z) + (spray ? 0.15 + R() * 0.45 : 0.6 + R() * 0.8), z, ts], i * 4);
    const out = spray ? 4.0 + R() * 7.0 : 2.5 + R() * 5.5;
    const drag = spray ? 40 + R() * 12 : 16 + R() * 16;   // the wake drags the dust along behind the bike for a moment
    aVel.set([sx * side * out * (spray ? 0.6 : 1) + tmp.dx * drag, (spray ? 0.6 : 1.6) + R() * (spray ? 2.2 : 3.4), sz * side * out * (spray ? 0.6 : 1) + tmp.dz * drag, spray ? 0.9 + R() * 0.9 : 6.5 + R() * 4.0], i * 4);   // xyz velocity, life
    aRnd.set([R(), R(), spray ? 0.7 + R() * 0.8 : 1.6 + R() * 1.8, spray ? 4 + R() * 5 : 12 + R() * 19], i * 4);                                                                               // rot, tint, start size, end size
  }
  g.setAttribute('aSpawn', new THREE.InstancedBufferAttribute(aSpawn, 4)); g.setAttribute('aVel', new THREE.InstancedBufferAttribute(aVel, 4)); g.setAttribute('aRnd', new THREE.InstancedBufferAttribute(aRnd, 4));
  g.instanceCount = N;
  const dustMat = new THREE.ShaderMaterial({
    uniforms: { ...U, tPuff: { value: puffTexture() }, uT: { value: 0 }, uWind: { value: new THREE.Vector3(W[0], 0, W[1]) }, uVis: { value: 1 }, uBike: { value: new THREE.Vector3(0, -1e5, 0) } },
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */`
      attribute vec4 aSpawn, aVel, aRnd; uniform float uT, uVis; uniform vec3 uWind, uBike;
      varying vec2 vUv; varying float vA; varying vec3 vW; varying float vTint;
      void main(){
        float age = uT - aSpawn.w, life = aVel.w;
        if (age < 0.0 || age > life || uVis < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float k = 1.2, spread = (1.0 - exp(-age*k))/k;
        vec3 c = aSpawn.xyz + aVel.xyz*spread + uWind*(4.5*age) + vec3(0.0, 0.7*age, 0.0);
        float sz = mix(aRnd.z, aRnd.w, 1.0 - exp(-age/2.2));
        vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float a = aRnd.x*6.2832 + age*(aRnd.y - 0.5)*0.4, ca = cos(a), sa = sin(a);
        vec2 q = vec2(position.x*ca - position.y*sa, position.x*sa + position.y*ca) * sz;
        vW = c + camR*q.x + camU*q.y;
        float dc = distance(c, cameraPosition);
        vA = smoothstep(0.0, 0.35, age) * (1.0 - smoothstep(life*0.45, life, age)) * smoothstep(2.5, 8.0, dc) * mix(0.80, 0.38, smoothstep(0.0, life, age)) * (life < 2.5 ? 1.0 : 1.0);
        { vec3 cb = uBike + vec3(0.0, 0.9, 0.0) - cameraPosition; float L = length(cb), t = clamp(dot(c - cameraPosition, cb)/max(L*L, 1e-3), 0.0, 1.0);   // thin the dust that sits between the lens and the rider
          float dl = distance(c, cameraPosition + cb*t); float hi = smoothstep(uBike.y + 0.3, uBike.y + 1.6, c.y + 0.2*sz);   // keep the low dust boiling under and behind the bike
          vA *= mix(1.0, mix(0.55, 1.0, smoothstep(1.2, 4.5, dl)), step(t, 0.97)*(1.0 - step(30.0, L))*hi); }
        vUv = position.xy + 0.5; vTint = aRnd.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tPuff; varying vec2 vUv; varying float vA; varying vec3 vW; varying float vTint;
      ${ATMO}
      void main(){
        float a = texture2D(tPuff, vUv).a * vA; if (a < 0.003) discard;
        vec3 V = normalize(vW - cameraPosition);
        float fwd = pow(max(dot(V, uSunDir), 0.0), 4.0);
        vec3 dust = mix(vec3(0.74, 0.62, 0.45), vec3(0.66, 0.55, 0.40), vTint);
        vec3 col = dust * (vec3(0.50, 0.50, 0.52) + uSunCol*(0.70 + 0.55*fwd));
        gl_FragColor = vec4(atmoApply(col, vW, cameraPosition), a);
      }`,
  });
  const dust = new THREE.Mesh(g, dustMat); dust.frustumCulled = false; dust.renderOrder = 5; if (!DBG.includes('d')) scene.add(dust);

  const st = {};
  return function update(T, visible) {
    const on = visible && T > BIKE_T0 && T < BIKE_T1;
    root.visible = on; dustMat.uniforms.uVis.value = visible ? 1 : 0; dustMat.uniforms.uT.value = T;
    if (!on) { dustMat.uniforms.uBike.value.set(0, -1e5, 0); return null; }
    bikeAt(T, heightAt, st);
    bike.position.set(st.x, st.y, st.z); dustMat.uniforms.uBike.value.set(st.x, st.y, st.z);
    bike.rotation.set(0, Math.atan2(st.dx, st.dz), 0, 'YXZ'); bike.rotation.x = -st.pitch; bike.rotation.z = st.roll;
    shadow.position.set(st.x, st.ground + 0.08, st.z); shadow.rotation.z = -Math.atan2(st.dx, st.dz);
    bike.updateMatrixWorld(true);                               // hot air behind each nozzle, for the heat-haze pass
    st.heat = flames.map((f) => [f.localToWorld(new THREE.Vector3(0, -0.15, 0)), f.localToWorld(new THREE.Vector3(0, -FB_L * 2.8, 0))]);
    flameMat.uniforms.uT.value = T; flameMat.uniforms.uK.value = 2.0; throatMat.uniforms.uT.value = T; antTip.visible = (T % 1.2) < 0.25;
    // scarf ripple: a travelling wave that grows towards the free end
    for (const s of scarves) {
      const p = s.g.attributes.position.array, b = s.base;
      for (let i = 0; i < p.length; i += 3) {
        const v = -b[i + 2] / s.len, w = b[i] / s.w;           // v: 0 at the shoulders, 1 at the hem; w: -0.5..0.5 across
        const k = Math.min(1, v * 2.5), k2 = k * k;              // pinned at the shoulders, free from a third of the way down
        // heavy wool: slower, longer waves, deep vertical folds, the free half sags and its sides wrap down
        const wave = Math.sin(T * 9 - v * 6 + w * 2.0) * 0.17 + Math.sin(T * 17 - v * 11 - w * 3) * 0.04 + Math.sin(T * 4.6 - v * 3) * 0.08;
        const folds = Math.sin(w * Math.PI * 5.0 + T * 7 - v * 5) * 0.07 * (0.4 + v) + Math.sin(w * Math.PI * 9 - T * 11 + v * 8) * 0.02;
        const shoulder = (1 - Math.min(1, v * 6)) * (w * w * 0.5);    // the top edge drapes round the shoulders
        p[i + 1] = b[i + 1] - shoulder - 0.06 * Math.min(1, v * 5) + v * wave * 0.85 * k + folds * k2 - v * v * 0.2 - w * w * v * 0.5;
        p[i] = b[i] * (1 + v * 0.1 - 0.12 * k2 * (0.5 + 0.5 * Math.sin(T * 11 - v * 8))) + v * 0.07 * Math.sin(T * 9 - v * 5) + v * v * (0.3 + 0.08 * Math.sin(T * 2.3));   // breathes as it ripples; the cross-wind carries the free end to one side
        p[i + 2] = b[i + 2] * (1 - 0.06 * k2 * (0.5 + 0.5 * Math.sin(T * 15 - v * 9)));
      }
      s.g.attributes.position.needsUpdate = true; s.g.computeVertexNormals();
    }
    return st;
  };
}
