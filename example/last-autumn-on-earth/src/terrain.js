import * as THREE from 'three';
import { patch, rep, mulberry, smooth } from './core.js';
import { NOISE } from './glsl.js';

// ---- CPU noise for the height field -------------------------------------------------
const PERM = new Uint8Array(512);
{ const r = mulberry(1234), p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const G2 = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
function perlin(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const g = (h, a, b) => { const q = G2[h & 7]; return q[0] * a + q[1] * b; };
  const aa = g(PERM[X + PERM[Y]], xf, yf), ba = g(PERM[X + 1 + PERM[Y]], xf - 1, yf), ab = g(PERM[X + PERM[Y + 1]], xf, yf - 1), bb = g(PERM[X + 1 + PERM[Y + 1]], xf - 1, yf - 1);
  return (aa + (ba - aa) * u) + ((ab + (bb - ab) * u) - (aa + (ba - aa) * u)) * v;
}
function fbm(x, y, o) { let a = 0.5, s = 0, n = 0; for (let i = 0; i < o; i++) { s += a * perlin(x, y); n += a; x = x * 2.03 + 11.7; y = y * 2.03 + 5.3; a *= 0.5; } return s / n; }
function ridged(x, y, o) { let a = 0.5, s = 0, n = 0, w = 1; for (let i = 0; i < o; i++) { let v = 1 - Math.abs(perlin(x, y)); v *= v * w; w = Math.min(1, v * 1.6); s += a * v; n += a; x = x * 2.07 + 3.1; y = y * 2.07 + 8.9; a *= 0.5; } return s / n; }

export const TOWER = { x: 30, z: -150 }, GLOBE = { x: -27, z: -106 };
export function heightAt(x, z) {
  const D = Math.hypot(x, z);
  let h = 0;
  const f = Math.max(0, -z);
  h -= 0.045 * Math.min(f, 150);
  h -= 78 * (1 - Math.exp(-Math.max(0, -0.75 * x - 0.66 * z - 20) / 650));
  h -= 30 * smooth(60, 500, x - 60 + f * 0.1);
  const dt = Math.hypot(x - TOWER.x, z - TOWER.z);
  h += 2.2 * Math.exp(-(dt * dt) / (2 * 46 * 46));
  const dg = Math.hypot(x - GLOBE.x, z - GLOBE.z);
  h += 2.6 * Math.exp(-(dg * dg) / (2 * 9 * 9));
  h += 0.8 * fbm(x * 0.05, z * 0.05, 4) * smooth(3, 40, D);
  h += 5.0 * fbm(x * 0.008 + 3, z * 0.008, 4) * smooth(40, 300, D);
  h += 74 * fbm(x / 1050 + 7, z / 1050, 5) * smooth(240, 1500, D);
  h += 30 * ridged(x / 2600 + 3, z / 2600 + 1, 4) * smooth(900, 3200, D);
  // lone mesa standing in front of the range (left of frame)
  const dm = Math.hypot(x + 4500, z + 7790);
  if (dm < 2400) { h += 300 * smooth(980, 430, dm + 150 * fbm(x / 380, z / 380, 3)) + 120 * smooth(2000, 650, dm); }
  const m = smooth(4300, 9200, D);
  if (m > 0) {
    const r = ridged(x / 5600 + 1.7, z / 5600 + 0.4, 6);
    const big = 0.55 + 0.9 * (fbm(x / 15000 + 2, z / 15000 + 5, 2) + 0.5);
    h += m * (Math.pow(r, 1.8) * 1150 * Math.max(0.25, big) + 95);   // v3.7: a little taller (more would show the mesh rings as terraces)
  }
  return h;
}

const WORLD_VARY = /* glsl */`varying vec3 vWP; varying vec3 vWN;`;
export const PERTURB = /* glsl */`
vec3 perturbH(vec3 sp, vec3 sn, vec2 dH){
  vec3 sx = normalize(dFdx(sp)), sy = normalize(dFdy(sp));
  vec3 r1 = cross(sy, sn), r2 = cross(sn, sx);
  float det = dot(sx, r1);
  return normalize(abs(det)*sn - sign(det)*(dH.x*r1 + dH.y*r2));
}`;
function worldVaryings(s) {
  s.vertexShader = rep(s.vertexShader, '#include <common>', '#include <common>\n' + WORLD_VARY);
  s.vertexShader = rep(s.vertexShader, '#include <project_vertex>', /* glsl */`#include <project_vertex>
    { vec4 wp4 = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        wp4 = instanceMatrix * wp4; vWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      #else
        vWN = normalize(mat3(modelMatrix) * objectNormal);
      #endif
      vWP = (modelMatrix * wp4).xyz; }`);
}

export function buildTerrain(tex, sunDir) {
  const NA = 1100, NR = 430, a0 = -Math.PI, a1 = Math.PI, r0 = 4.5, r1 = 27000, AZ = 45;   // full circle around a point behind the trailer cameras, so the free camera can turn round
  const pos = new Float32Array((NA + 1) * (NR + 1) * 3), uv = new Float32Array((NA + 1) * (NR + 1) * 2);
  let k = 0, q = 0;
  for (let i = 0; i <= NR; i++) {
    const r = r0 * Math.pow(r1 / r0, i / NR);
    for (let j = 0; j <= NA; j++) {
      const a = a0 + (a1 - a0) * j / NA, x = r * Math.sin(a), z = -r * Math.cos(a) + AZ;
      pos[k++] = x; pos[k++] = heightAt(x, z); pos[k++] = z; uv[q++] = x * 0.29; uv[q++] = z * 0.29;
    }
  }
  const idx = new Uint32Array(NA * NR * 6); k = 0;
  for (let i = 0; i < NR; i++) for (let j = 0; j < NA; j++) {
    const a = i * (NA + 1) + j, b = a + NA + 1;
    idx[k++] = a; idx[k++] = a + 1; idx[k++] = b; idx[k++] = b; idx[k++] = a + 1; idx[k++] = b + 1;
  }
  // Bake terrain self-shadowing (ray-march toward the sun over the height grid) and sky occlusion per vertex.
  // The sun never moves, so this replaces a shadow map for everything beyond the near cascade.
  const bake = new Float32Array((NA + 1) * (NR + 1) * 2), LR = Math.log(r1 / r0), ROW = (NA + 1) * 3;
  const sampleH = (x, z) => {
    const zz = AZ - z, r = Math.hypot(x, zz);
    if (r <= r0) return -1e9;
    const fi = NR * Math.log(r / r0) / LR, fj = NA * (Math.atan2(x, zz) - a0) / (a1 - a0);
    if (fi >= NR || fj <= 0 || fj >= NA) return -1e9;
    const i = fi | 0, j = fj | 0, u = fi - i, v = fj - j, b = (i * (NA + 1) + j) * 3 + 1;
    const h0 = pos[b] + (pos[b + 3] - pos[b]) * v, h1 = pos[b + ROW] + (pos[b + ROW + 3] - pos[b + ROW]) * v;
    return h0 + (h1 - h0) * u;
  };
  const Lx = sunDir.x, Ly = sunDir.y, Lz = sunDir.z, DIRS = [];
  for (let d = 0; d < 8; d++) DIRS.push([Math.cos(d * Math.PI / 4 + 0.3), Math.sin(d * Math.PI / 4 + 0.3)]);
  for (let i = 0, vtx = 0; i <= NR; i++) {
    const r = r0 * Math.pow(r1 / r0, i / NR), s0 = Math.max(1.5, r * 0.012);
    for (let j = 0; j <= NA; j++, vtx++) {
      const x = pos[vtx * 3], y = pos[vtx * 3 + 1], z = pos[vtx * 3 + 2];
      let vis = 1, s = s0;
      for (let n = 0; n < 34 && s < 8000; n++, s *= 1.24) { const m = (y + Ly * s + 0.25 - sampleH(x + Lx * s, z + Lz * s)) / s; if (m < vis) vis = m; if (vis <= 0) break; }
      bake[vtx * 2] = Math.min(1, Math.max(0, vis * 9));
      let occ = 0;
      for (let d = 0; d < 8; d++) {
        let t = 0, q = s0 * 0.8;
        for (let n = 0; n < 7; n++, q *= 1.9) { const e = (sampleH(x + DIRS[d][0] * q, z + DIRS[d][1] * q) - y) / q; if (e > t) t = e; }
        occ += t / Math.sqrt(1 + t * t);
      }
      bake[vtx * 2 + 1] = Math.max(0, 1 - occ / 8 * 1.15);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.setAttribute('aBake', new THREE.BufferAttribute(bake, 2));
  g.computeVertexNormals(); g.computeBoundingSphere();
  { // the first and last columns are the same seam: give them one shared normal
    const n = g.attributes.normal.array;
    for (let i = 0; i <= NR; i++) { const a = i * (NA + 1) * 3, b = a + NA * 3; for (let c = 0; c < 3; c++) { const m = (n[a + c] + n[b + c]) * 0.5; n[a + c] = n[b + c] = m; } }
  }
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); black.needsUpdate = true;
  const occ = { tOccN: { value: black }, tOccF: { value: black }, uOccN: { value: new THREE.Vector3(0, 0, 1) }, uOccF: { value: new THREE.Vector3(0, 0, 1) } };
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0, normalMap: tex.dirtN, normalScale: new THREE.Vector2(0.9, 0.9) });
  patch(mat, (s) => {
    worldVaryings(s);
    s.vertexShader = rep(s.vertexShader, '#include <common>', '#include <common>\nattribute vec2 aBake; varying vec2 vBake;');
    s.vertexShader = rep(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvBake = aBake;');
    let f = s.fragmentShader;
    f = rep(f, '#include <common>', '#include <common>\n' + WORLD_VARY + '\nvarying vec2 vBake; uniform sampler2D tDirt, tOccN, tOccF; uniform vec3 uOccN, uOccF; uniform float uDirtMean, uTime;\n' + NOISE + PERTURB);
    f = rep(f, '#include <map_fragment>', /* glsl */`#include <map_fragment>
    float tNear, tOcc = 0.0, tMh = 0.0, tMk = 0.0;
    {
      vec3 P = vWP; vec3 N = normalize(vWN);
      float dist = length(P - cameraPosition), slope = 1.0 - N.y;
      vec3 sand = vec3(0.50, 0.39, 0.235), soil = vec3(0.30, 0.215, 0.125), straw = vec3(0.47, 0.345, 0.15), rock = vec3(0.55, 0.50, 0.41);
      float n1 = fbm2(P.xz*0.035), n2 = fbm2(P.xz*0.21 + 5.0), n3 = fbm2(P.xz*0.0045 + 9.0);
      vec3 c = mix(soil, straw, smoothstep(0.30, 0.62, n1*0.6 + n2*0.4));
      c = mix(c, sand, smoothstep(0.50, 0.72, n3)*0.65);
      float far = smoothstep(180.0, 1600.0, dist);
      vec3 cf = mix(vec3(0.40, 0.30, 0.155), vec3(0.27, 0.245, 0.10), smoothstep(0.35, 0.65, n3));
      cf = mix(cf, vec3(0.45, 0.215, 0.07), smoothstep(0.52, 0.74, fbm2(P.xz*0.0021 + 31.0))*0.65);
      cf = mix(cf, vec3(0.52, 0.42, 0.26), smoothstep(0.55, 0.8, fbm2(P.xz*0.0007 + 3.0))*0.6);
      cf = mix(cf, vec3(0.16, 0.15, 0.07), smoothstep(0.56, 0.70, fbm2(P.xz*0.0033 + 71.0))*0.75);       // dark scrub patches
      cf = mix(cf, vec3(0.62, 0.53, 0.37), smoothstep(0.035, 0.0, abs(fbm2(P.xz*0.0011 + 17.0) - 0.5))*0.8);  // dry washes
      cf *= 0.80;
      c = mix(c, cf, far*0.92);
      float pz = -P.z;
      float wig = mix(1.0, 0.12, smoothstep(-150.0, -420.0, pz));   // out on the plain the road runs in long easy curves
      float pc = 2.6 + wig*(4.2*sin(pz*0.043 + 0.6) + 2.0*sin(pz*0.11 + 2.0)) + 14.0*(1.0 - wig)*sin(pz*0.0042 + 1.1) + pz*0.115;
      float pw = (1.5 + 0.5*sin(pz*0.2)) * mix(1.0, 1.7, smoothstep(-150.0, -450.0, pz));   // wider out on the plain, where the hoverbike runs
      float path = smoothstep(pw + 1.0, pw - 0.25, abs(P.x - pc) + (n2 - 0.5)*1.7) * smoothstep(125.0, 70.0, pz);
      c = mix(c, vec3(0.60, 0.50, 0.355), path*0.88);
      float rut = smoothstep(0.30, 0.10, abs(abs(P.x - pc + (n2 - 0.5)*0.5) - 0.62)) * path;      // twin wheel ruts
      c = mix(c, c*vec3(0.70, 0.66, 0.60), rut*0.75);
      c = mix(c, mix(soil, straw, 0.6), smoothstep(0.26, 0.0, abs(P.x - pc)) * path * smoothstep(0.42, 0.6, n2) * 0.7);   // grassy crown
      float rk = smoothstep(0.20, 0.42, slope + (n2 - 0.5)*0.22);
      float mtn = smoothstep(90.0, 420.0, P.y);
      float strata = 0.92 + 0.14*vnoise2(vec2(P.y*0.30 + n1*3.0, n3*4.0));
      // mountain relief finer than the mesh: ridges and gullies running down the slope (also shades the rock below)
      {
        float fp = max(length(dFdx(P.xz)), length(dFdy(P.xz)));
        float fq = 0.0014, am = 1.0, sum = 0.0;
        for (int i = 0; i < 4; i++) {
          float fd = 1.0 - smoothstep(0.035, 0.11, fq*fp);   // only features many pixels wide: finer ones read as crinkled foil
          vec2 q = P.xz*fq + float(i)*3.7; q += 0.9*vec2(vnoise2(q*0.5 + 1.3), vnoise2(q*0.5 + 7.1));   // domain warp: winding ridges
          float rr = 1.0 - abs(2.0*vnoise2(q) - 1.0);
          float bl = vnoise2(P.xz*fq*1.3 + float(i)*5.1);
          tMh += am*fd*(0.7*rr*rr + 0.3*bl); sum += am; fq *= 2.3; am *= 0.5;
        }
        tMh /= sum; tMk = smoothstep(40.0, 260.0, P.y) * smoothstep(300.0, 1500.0, dist);
      }
      vec3 rc = mix(rock, vec3(0.36, 0.32, 0.265), mtn) * strata * mix(1.0, mix(0.66, 1.14, fbm2(P.xz*0.0042 + 11.0)), mtn);
      rc = mix(rc, rc*vec3(0.72, 0.66, 0.56), smoothstep(0.5, 0.8, fbm2(P.xz*vec2(0.02, 0.02) + P.y*0.05)));
      // gullies darker, crests lighter; scrub on the lower, gentler slopes; pale scree where the slope eases at the foot
      rc *= mix(1.0, 0.68 + 0.24*tMh, tMk);
      // bedded strata, desert varnish and talus on the mountain faces (after glsl-studies terrain/03 "bedded canyon", MIT):
      // gently dipping beds in three tones with pale benches, dark mineral streaks running down the steep faces,
      // each detail faded by the pixel footprint so the far range stays calm
      {
        float fpy = max(fwidth(P.y), 0.05), fpx = max(length(fwidth(P.xz)), 0.05);
        float steep = smoothstep(0.22, 0.50, slope), mm = mtn * smoothstep(250.0, 900.0, dist);
        float z = P.y + 16.0*sin(P.x*0.0019 + 1.3) + 10.0*sin(P.z*0.0016 + 0.4) + 6.0*vnoise2(P.xz*0.004);
        float a1 = 1.0 - smoothstep(4.0, 10.0, fpy), a2 = 1.0 - smoothstep(1.5, 4.0, fpy), a0 = 1.0 - smoothstep(9.0, 22.0, fpy);
        float aL = 1.0 - smoothstep(30.0, 70.0, fpy);
        float big = vnoise2(vec2(z*0.0085, (P.x - P.z)*0.0004));                       // formations a hundred metres thick: read from 10 km
        float bw = 0.5 + 0.55*(big - 0.5) + aL*0.10*sin(z*0.052 + 6.0*big) + a0*0.7*(vnoise2(vec2(z*0.042, (P.x + P.z)*0.0011)) - 0.5)
                 + 0.07*a1*sin(z*0.21) + 0.04*a2*sin(z*0.55);
        vec3 face = mix(rc*vec3(0.72, 0.66, 0.61), rc*vec3(1.10, 1.00, 0.86), smoothstep(0.36, 0.62, bw));
        face = mix(face, rc*vec3(1.28, 1.20, 1.05), smoothstep(0.60, 0.74, bw)*0.8);
        float seep = smoothstep(0.46, 0.76, vnoise2(vec2(P.x*0.021 + P.z*0.014, P.y*0.0017 + 3.0))) * (1.0 - smoothstep(12.0, 30.0, fpx));
        float varn = smoothstep(0.40, 0.68, vnoise2(vec2(P.x*0.009 - P.z*0.006, P.y*0.0011)));
        face = mix(face, rc*vec3(0.42, 0.37, 0.35), steep*(0.20 + 0.38*seep)*varn);
        float talus = smoothstep(0.10, 0.20, slope)*(1.0 - smoothstep(0.24, 0.36, slope))*(1.0 - smoothstep(180.0, 650.0, P.y));
        face = mix(face, rc*vec3(1.13, 1.08, 0.98), talus*0.45*smoothstep(0.4, 0.7, vnoise2(P.xz*0.012)));
        rc = mix(rc, face, mm*max(steep, 0.8));
      }
      rc = mix(rc, vec3(0.25, 0.23, 0.15), tMk * smoothstep(0.55, 0.85, N.y) * (1.0 - smoothstep(150.0, 520.0, P.y)) * smoothstep(0.45, 0.7, fbm2(P.xz*0.0016 + 4.0)) * 0.8);
      c = mix(c, rc, max(rk, mtn*0.8));
      // snow on the high peaks of the far range: a ragged snow line, held on gentler faces, streaking down gullies; none on the mesa
      {
        float sl = 1080.0 + 220.0*(fbm2(P.xz*0.00045 + 3.0) - 0.5) + 120.0*(vnoise2(P.xz*0.004) - 0.5);
        float hold = smoothstep(0.30, 0.62, N.y + 0.30*(tMh - 0.5));                // sticks to the gentler faces and the ridge crests
        float sn = smoothstep(sl - 40.0, sl + 160.0, P.y) * hold * smoothstep(2500.0, 4500.0, dist);
        sn = max(sn, smoothstep(sl + 150.0, sl + 420.0, P.y) * smoothstep(0.15, 0.40, N.y) * smoothstep(2500.0, 4500.0, dist));
        c = mix(c, vec3(0.70, 0.72, 0.76)*(0.92 + 0.16*tMh), clamp(sn, 0.0, 1.0)*0.9);
      }
      tNear = 1.0 - smoothstep(60.0, 420.0, dist);
      float dl = dot(texture2D(tDirt, vNormalMapUv).rgb, vec3(0.3333)) * 0.6 + dot(texture2D(tDirt, vNormalMapUv*0.137).rgb, vec3(0.3333)) * 0.4;
      c *= mix(1.0, clamp(dl / uDirtMean, 0.45, 1.75), 0.85*tNear + 0.1);
      // soft occlusion under plants (canopy shade + litter), near and far maps
      vec2 un = (P.xz - uOccN.xy)/uOccN.z + 0.5, uf = (P.xz - uOccF.xy)/uOccF.z + 0.5;
      if (un.x > 0.0 && un.x < 1.0 && un.y > 0.0 && un.y < 1.0) tOcc = texture2D(tOccN, un).r;
      if (uf.x > 0.0 && uf.x < 1.0 && uf.y > 0.0 && uf.y < 1.0) tOcc = max(tOcc, texture2D(tOccF, uf).r);
      c *= 1.0 - 0.62*tOcc;
      c *= mix(0.80, 1.04, vBake.y);          // dust and damp collect in hollows
      // sand streaming over the flat plain on the wind: long thin ribbons that race downwind in gusts
      {
        vec2 Wd = vec2(0.94, 0.34), Wp = vec2(-0.34, 0.94);
        float al = dot(P.xz, Wd), ac = dot(P.xz, Wp), fpa = max(length(fwidth(P.xz)), 0.02);
        float gust = 0.3 + 0.7*smoothstep(0.30, 0.62, vnoise2(vec2(al*0.008 - uTime*0.09, ac*0.025)));
        float fac = fwidth(ac), fal = fwidth(al);        // footprint across and along the wind: the ribbons only need resolving across
        float rib = mix(0.5, vnoise2(vec2((al - uTime*7.0)*0.012, ac*0.12)), (1.0 - smoothstep(0.3, 0.7, fac*0.12))*(1.0 - smoothstep(0.3, 0.7, fal*0.012)));
        float rib2 = mix(0.5, vnoise2(vec2((al - uTime*9.0)*0.03, ac*0.35 + 7.0)), (1.0 - smoothstep(0.3, 0.7, fac*0.35))*(1.0 - smoothstep(0.3, 0.7, fal*0.03)));
        float sand = gust*(smoothstep(0.45, 0.72, rib)*0.8 + smoothstep(0.5, 0.78, rib2)*0.55);
        sand *= (1.0 - smoothstep(0.12, 0.24, slope)) * (1.0 - mtn) * (1.0 - smoothstep(150.0, 600.0, length(P - cameraPosition)));
        c = mix(c, vec3(0.82, 0.70, 0.50), clamp(sand, 0.0, 1.0)*0.5);
      }
      diffuseColor.rgb = c;
    }`);
    f = rep(f, '#include <normal_fragment_maps>', /* glsl */`
      { vec3 mapN = texture2D(normalMap, vNormalMapUv).xyz*2.0 - 1.0; mapN.xy *= normalScale * tNear; normal = normalize(tbn * mapN); }
      {
        // procedural micro-relief; each octave fades out before it would alias at this pixel footprint
        float fp = max(length(dFdx(vWP.xz)), length(dFdy(vWP.xz)));
        float hgt = 0.0, fq = 0.021, am = 2.7;
        for (int i = 0; i < 5; i++) { float fd = 1.0 - smoothstep(0.16, 0.40, fq*fp); hgt += am*fd*vnoise2(vWP.xz*fq + float(i)*7.31); fq *= 2.7; am *= 0.40; }
        normal = perturbH(-vViewPosition, normal, vec2(dFdx(hgt), dFdy(hgt)));
        float hm = tMh * 32.0 * tMk;                 // metres of ridge-and-gully relief on the far range
        { // ledges where the harder beds crop out on steep faces (same beds as the colour bands)
          float fpy = max(fwidth(vWP.y), 0.05), st = smoothstep(0.22, 0.50, 1.0 - normalize(vWN).y);
          float z = vWP.y + 16.0*sin(vWP.x*0.0019 + 1.3) + 10.0*sin(vWP.z*0.0016 + 0.4) + 6.0*vnoise2(vWP.xz*0.004);
          // v3.8: a smooth (sine) ledge profile, faded out early. The old sawtooth (fract) had a hard step every 28 m, and its
          // derivative drew rows of bright and dark dashes across the far peaks, like brickwork
          float led = 0.5 + 0.5*sin(6.2832*(z/28.0 + 0.25*vnoise2(vWP.xz*0.003)));
          hm += 1.2*led*st*(1.0 - smoothstep(1.5, 4.0, fpy))*(1.0 - smoothstep(5.0, 12.0, fpy))*smoothstep(90.0, 420.0, vWP.y)*smoothstep(250.0, 900.0, length(vWP - cameraPosition));
        }
        normal = perturbH(-vViewPosition, normal, vec2(dFdx(hm), dFdy(hm)));
      }`);
    f = rep(f, '#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
      { float vb = mix(vBake.x, 0.35 + 0.65*vBake.x, smoothstep(2500.0, 6000.0, length(vWP - cameraPosition)));   // far ridges: softer baked shadow, so the coarse mesh does not show as steps
        reflectedLight.directDiffuse *= vb; reflectedLight.directSpecular *= vb; }
      { float tA = vBake.y * (1.0 - 0.4*tOcc); reflectedLight.indirectDiffuse *= tA; reflectedLight.indirectSpecular *= tA; }`);
    s.fragmentShader = f;
  }, { tDirt: { value: tex.dirtC }, uDirtMean: { value: tex.dirtMean }, ...occ });
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true; mesh.castShadow = false; mesh.frustumCulled = false;
  mesh.userData.occ = occ;
  return mesh;
}

// ---- limestone outcrops -----------------------------------------------------------------
function rockGeo(seed, sw = 44, sh = 30) {
  const g = new THREE.SphereGeometry(1, sw, sh), p = g.attributes.position, r = mulberry(seed), ox = r() * 50, oy = r() * 50;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 + 0.42 * fbm(x * 1.3 + ox, z * 1.3 + oy + y * 1.1, 4) + 0.16 * ridged(x * 3.1 + oy, y * 3.1 + z * 2.0 + ox, 3);
    x *= n; z *= n; y *= n * 0.78;
    y = y + (Math.round(y * 4.2) / 4.2 - y) * 0.55;                 // bedding planes
    x += 0.05 * Math.sin(y * 21 + ox); 
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}
export function buildRocks(scene) {
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93 }), (s) => {
    worldVaryings(s);
    let f = s.fragmentShader;
    f = rep(f, '#include <common>', '#include <common>\n' + WORLD_VARY + '\n' + NOISE);
    f = rep(f, '#include <map_fragment>', /* glsl */`#include <map_fragment>
    {
      vec3 P = vWP; vec3 N = normalize(vWN);
      float w = fbm3(P*0.45);
      float bed = vnoise2(vec2(P.y*2.2 + w*2.5, 1.0));
      vec3 c = mix(vec3(0.43, 0.39, 0.32), vec3(0.27, 0.235, 0.185), smoothstep(0.35, 0.75, bed));
      c = mix(c, vec3(0.50, 0.46, 0.39), smoothstep(0.55, 0.8, fbm3(P*1.7 + 4.0))*0.6);
      c *= 0.70 + 0.6*fbm3(P*5.0);
      float streak = smoothstep(0.55, 0.85, fbm2(vec2(P.x*0.9 + P.z*0.7, P.y*0.12)));
      c = mix(c, c*vec3(0.55, 0.50, 0.44), streak*0.6*(1.0 - N.y));
      c = mix(c, vec3(0.30, 0.22, 0.10), smoothstep(0.55, 0.9, N.y)*smoothstep(0.4, 0.7, w)*0.7);   // dry moss / dust on top
      diffuseColor.rgb = c;
    }`);
    s.fragmentShader = f;
  });
  const geos = [rockGeo(3), rockGeo(8), rockGeo(15, 22, 14)], lists = [[], [], []], rng = mulberry(99), d = new THREE.Object3D();
  const put = (x, z, s, sy = 1, sink = 0.35, small = false) => {
    const gi = small ? 2 : (rng() * 2) | 0;
    d.position.set(x, heightAt(x, z) - s * sy * sink, z); d.rotation.set((rng() - 0.5) * 0.25, rng() * 6.28, (rng() - 0.5) * 0.25); d.scale.set(s * (0.8 + rng() * 0.5), s * sy, s * (0.8 + rng() * 0.5));
    d.updateMatrix(); lists[gi].push(d.matrix.clone());
  };
  // cliff band below the saucer, on the camera-facing side of the hill
  for (let i = 0; i < 34; i++) {
    const a = (-165 + rng() * 190) * Math.PI / 180, r = 43 + rng() * 15;
    put(TOWER.x + Math.sin(a) * r, TOWER.z + Math.cos(a) * r, 4.5 + rng() * 6.5, 0.55 + rng() * 0.35, 0.3);
  }
  for (let i = 0; i < 9; i++) { const a = rng() * 6.28, r = 2 + rng() * 9; put(GLOBE.x + Math.sin(a) * r, GLOBE.z + Math.cos(a) * r, 2.6 + rng() * 3.4, 0.6 + rng() * 0.3, 0.45); }
  for (let i = 0; i < 80; i++) { const x = -110 + rng() * 190, z = -14 - rng() * 150; put(x, z, 0.25 + rng() * rng() * 1.9, 0.6 + rng() * 0.3, 0.4, true); }
  for (let i = 0; i < 3; i++) {
    const im = new THREE.InstancedMesh(geos[i], mat, lists[i].length);
    lists[i].forEach((m, j) => im.setMatrixAt(j, m));
    im.castShadow = im.receiveShadow = true; im.frustumCulled = false; scene.add(im);
  }
}
export { worldVaryings, WORLD_VARY, fbm };
