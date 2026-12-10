import * as THREE from 'three';
import { patch, rep, mulberry, W, U } from './core.js';
import { NOISE } from './glsl.js';

// The hero: a weathered dome station hanging over the cloud sea on two thruster columns. Everything is procedural:
// lathe profiles for the body, tubes for ribs / pipes / cables, instanced boxes for greebles and the lattice masts.
// Panels, seams, rivets, drips, rust and soot come from one hull shader in object space.

const D2R = Math.PI / 180;

// ---------- geometry helpers --------------------------------------------------------------
export function mergeGeos(list) {
  let nv = 0, ni = 0;
  for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), as = new Float32Array(nv), idx = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, ov * 3); nor.set(g.attributes.normal.array, ov * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, ov * 2);
    if (g.attributes.aS) as.set(g.attributes.aS.array, ov);
    if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[oi + i] = a[i] + ov; oi += a.length; }
    else { for (let i = 0; i < n; i++) idx[oi + i] = ov + i; oi += n; }
    ov += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aS', new THREE.BufferAttribute(as, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
// lathe from [[r, y], ...] listed bottom to top; adds aS = arc length along the profile (metres) for the panel layout
export function lathe(prof, seg = 256, phiStart = 0, phiLen = Math.PI * 2) {
  const pts = prof.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.001), y));
  const g = new THREE.LatheGeometry(pts, seg, phiStart, phiLen);
  const sArr = [0]; for (let j = 1; j < pts.length; j++) sArr.push(sArr[j - 1] + pts[j].distanceTo(pts[j - 1]));
  const n = g.attributes.position.count, as = new Float32Array(n), P = pts.length;
  for (let i = 0; i < n; i++) as[i] = sArr[i % P];
  g.setAttribute('aS', new THREE.BufferAttribute(as, 1));
  return g;
}
const tube = (pts, r, seg = 64, rs = 8, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed, 'centripetal'), seg, r, rs, closed);

// ---------- the hull shader -----------------------------------------------------------------
const HULL_PARS = NOISE + /* glsl */`
uniform vec4 uPan;    // panel width, height (m), row stagger, mapping (0 lathe, 1 box, 2 sphere)
uniform vec4 uWear;   // rust, soot, drips, seed
uniform vec3 uAlb;
uniform vec4 uWin;    // window band: s0, s1 (m along the profile), spacing, width
uniform vec4 uWinC;   // window colour (rgb) and how many are lit
uniform vec2 uGlint;  // soft-knee cap on the direct specular, grazing damping
uniform vec4 uArt;    // art-directed corrosion field round the axis: angle, y0, y1, strength (the reference's rust and soot, front left)
uniform float uLouv;  // share of panels carrying louvre grilles (threshold on a panel hash)
varying vec3 vOP; varying float vS; varying vec3 vON; varying vec3 vSeed;
vec3 hullAlb; float hullRough, hullMetal, hullH; vec3 hullEmis;
vec3 hullBump(vec3 sp, vec3 sn, vec2 dH){
  vec3 sx = dFdx(sp), sy = dFdy(sp);
  vec3 r1 = cross(sy, sn), r2 = cross(sn, sx);
  float det = dot(sx, r1) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 g = sign(det) * (dH.x*r1 + dH.y*r2);
  vec3 n = abs(det)*sn - g;
  float l = dot(n, n);
  return (l > 1e-20 && l < 1e30) ? n*inversesqrt(l) : sn;
}
void hullPattern(){
  vec2 pc;
  if (uPan.w < 0.5) { float th = atan(vOP.z, vOP.x); float r = length(vOP.xz); pc = vec2(th*max(r, 24.0), vS); }
  else if (uPan.w < 1.5) { vec3 an = abs(vON); pc = an.x > an.y && an.x > an.z ? vOP.zy : (an.y > an.z ? vOP.xz : vOP.xy); }
  else { vec3 nn = normalize(vOP); float R = length(vOP); pc = vec2(atan(nn.z, nn.x)*R*max(sqrt(max(1.0 - nn.y*nn.y, 0.0)), 0.2), asin(clamp(nn.y, -1.0, 1.0))*R); }
  float seed = uWear.w + dot(vSeed, vec3(0.013, 0.007, 0.011));
  vec2 fw = fwidth(pc); float fpx = max(max(fw.x, fw.y), 1e-4);
  float row = floor(pc.y/uPan.y);
  // panel layout: rows grouped in bands of three with one shared offset (no brickwork), columns split at random
  float band = floor(row/3.0);
  float x = pc.x/uPan.x + step(0.5, hash11(band*7.13 + seed))*uPan.z;
  float col = floor(x);
  float split = step(0.55, hash21(vec2(col, band) + seed));
  float xf = fract(x);
  float sub = split > 0.5 ? floor(xf*2.0) : 0.0;
  vec2 id = vec2(col*2.0 + sub, row);
  vec2 f = vec2(split > 0.5 ? fract(xf*2.0) : xf, fract(pc.y/uPan.y));
  vec2 cellW = vec2(uPan.x*(split > 0.5 ? 0.5 : 1.0), uPan.y);
  vec2 e = min(f, 1.0 - f)*cellW;
  // the bigger structural frame every four columns and every band reads stronger than the panel seams
  float frameX = min(fract(x/4.0), 1.0 - fract(x/4.0))*uPan.x*4.0, frameY = min(fract(row/3.0 + f.y/3.0), 1.0 - fract(row/3.0 + f.y/3.0))*uPan.y*3.0;
  float sd = min(e.x, e.y);
  float detK = 1.0 - smoothstep(0.18, 0.9, fpx);
  float seam = (1.0 - smoothstep(0.04, 0.04 + fpx*1.3, sd)) * mix(0.25, 1.0, detK);
  float frm = 1.0 - smoothstep(0.35, 0.35 + fpx*1.5, min(frameX, frameY));
  // sub-panel hatches / vents on some panels
  float hp = hash21(id + seed), hp2 = hash21(id + 13.7 + seed);
  vec2 cc = (f - 0.5)*cellW; float hatch = 0.0;
  if (hp2 > 0.72) { vec2 hs = cellW*vec2(0.30, 0.28); vec2 q = abs(cc) - hs; float hd = max(q.x, q.y); hatch = (1.0 - smoothstep(0.0, fpx*1.3 + 0.04, abs(hd) - 0.05))*detK; }
  float louv = 0.0;
  if (hp2 > uLouv) { float lv = abs(fract(f.y*7.0) - 0.5); louv = (1.0 - smoothstep(0.12, 0.12 + fpx*7.0/uPan.y, lv))*step(abs(cc.x), cellW.x*0.35)*step(abs(cc.y), cellW.y*0.38)*detK; }
  vec3 alb = uAlb * (0.95 + 0.10*hp);   // calmer panels: the reference reads as one weathered skin, not a checkerboard
  alb *= mix(1.0, 0.88, step(0.92, hp2)) * mix(1.0, 1.07, step(0.95, hp));
  // corrosion fields and soot (big), drips and rust bleeds from the seams (small)
  float big = fbm2(pc/62.0 + seed*3.1);
  float rustP = smoothstep(0.44, 0.64, big + 0.18*(hp - 0.5)) * uWear.x;
  float soot = smoothstep(0.52, 0.78, fbm2(pc/28.0 + 5.3 + seed)) * uWear.y;
  float below = (1.0 - f.y)*uPan.y;
  float colN = vnoise2(vec2(pc.x*1.3, row*3.1 + seed));
  float dlen = uPan.y*(0.3 + 0.9*hash21(vec2(floor(pc.x*1.3), row + seed)));
  float drip = smoothstep(0.55, 0.85, colN) * (1.0 - smoothstep(0.0, dlen, below)) * uWear.z * detK;
  float bleed = smoothstep(0.60, 0.80, vnoise2(vec2(pc.x*3.2, row*2.3 + seed))) * (1.0 - smoothstep(0.0, uPan.y*0.6, below)) * uWear.x * detK;
  alb = mix(alb, alb*vec3(0.45, 0.42, 0.40), drip*0.75);
  alb = mix(alb, vec3(0.26, 0.12, 0.05), bleed*0.6);
  alb = mix(alb, vec3(0.30, 0.17, 0.09)*(0.65 + 0.7*vnoise2(pc*0.45)), rustP*0.9);
  alb = mix(alb, vec3(0.018, 0.017, 0.016), soot*0.8);
  if (uArt.w > 0.0 && uPan.w < 0.5) {
    float tha = atan(vOP.z, vOP.x), dA = abs(mod(tha - uArt.x + 3.14159265, 6.2831853) - 3.14159265);
    float wA = exp(-(dA*dA)/(0.36*0.36)) * smoothstep(uArt.y, uArt.y + 10.0, vOP.y) * (1.0 - smoothstep(uArt.z - 10.0, uArt.z, vOP.y)) * uArt.w;
    float rA = smoothstep(0.36, 0.56, fbm2(pc/16.0 + 11.0) + 0.30*wA - 0.10) * wA;
    float sA = smoothstep(0.44, 0.70, fbm2(pc/9.0 + 3.3)) * wA;
    float streak = smoothstep(0.50, 0.85, vnoise2(vec2(pc.x*0.35, pc.y*0.015 + 2.0))) * wA;
    float bare = smoothstep(0.62, 0.80, fbm2(pc/6.0 + 21.0)) * wA;
    alb = mix(alb, vec3(0.46, 0.22, 0.07)*(0.7 + 0.6*vnoise2(pc*0.6)), rA*0.95);
    alb = mix(alb, vec3(0.016, 0.015, 0.014), max(sA*0.85, streak*0.55));
    alb = mix(alb, vec3(0.20, 0.21, 0.22), bare*0.45*(1.0 - sA));
    rustP = max(rustP, rA); soot = max(soot, sA);
  }
  alb *= 1.0 - seam*0.5 - hatch*0.35 - louv*0.4 - frm*0.35;
  hullAlb = alb;
  hullRough = clamp(0.44 + 0.28*(hp2 - 0.5) + rustP*0.42 + soot*0.3 + drip*0.1, 0.18, 0.96);
  hullMetal = mix(0.62, 0.08, max(rustP, soot*0.7));
  // relief: recessed seams and hatch outlines, rivet rows a hand-span apart
  float H = -seam*0.09 - hatch*0.05 - louv*0.04 + frm*0.18;
  if (detK > 0.01) {
    vec2 rq = vec2(pc.x/0.55, pc.y/0.55);
    float onSeam = 1.0 - smoothstep(0.18, 0.32, sd);
    float rv = length(fract(rq) - 0.5);
    H += (1.0 - smoothstep(0.10, 0.22, rv))*0.025*onSeam*detK*step(0.12, sd)*(1.0 - smoothstep(0.025, 0.07, fpx));
  }
  // relief only where it spans a few pixels: one-pixel seams and rivets tilt the normal hard and sparkle as the lens moves
  H *= 1.0 - 0.85*smoothstep(0.02, 0.10, fpx);
  hullH = H;
  hullEmis = vec3(0.0);
  if (uWinC.a > 0.0) {
    float sy = pc.y;
    if (sy > uWin.x && sy < uWin.y) {
      float wx = pc.x/uWin.z, wid = floor(wx);
      float inX = 1.0 - smoothstep(uWin.w*0.5, uWin.w*0.5 + fpx, abs(fract(wx) - 0.5)*uWin.z);
      float inY = smoothstep(uWin.x, uWin.x + fpx + 0.1, sy) * (1.0 - smoothstep(uWin.y - fpx - 0.1, uWin.y, sy));
      float on = step(1.0 - uWinC.a, hash11(wid*1.37 + seed*5.0));
      float lit = (0.55 + 0.9*hash11(wid*3.1 + seed));
      float k = mix(inX*inY, uWin.w/uWin.z*uWinC.a*0.9, smoothstep(0.4, 1.6, fpx/uWin.w));
      hullEmis = uWinC.rgb * lit * on * k;
      hullAlb *= 1.0 - inX*inY*0.8;
    }
  }
}
`;
export function makeHull(o = {}) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.5, envMapIntensity: o.env ?? 1.6, side: o.side ?? THREE.FrontSide });
  const uni = {
    uPan: { value: new THREE.Vector4(...(o.pan || [7.0, 4.6, 0.5, 0])) },
    uWear: { value: new THREE.Vector4(...(o.wear || [0.7, 0.6, 0.8, 1.0])) },
    uAlb: { value: new THREE.Vector3(...(o.alb || [0.105, 0.110, 0.118])) },
    uWin: { value: new THREE.Vector4(...(o.win || [0, 0, 1, 0])) },
    uWinC: { value: new THREE.Vector4(...(o.winC || [0, 0, 0, 0])) },
    uGlint: { value: new THREE.Vector2(3.2, 0.3) },
    uArt: { value: new THREE.Vector4(...(o.art || [0, 0, 0, 0])) },
    uLouv: { value: o.louv ?? 0.90 },
  };
  patch(m, (s) => {
    s.vertexShader = 'attribute float aS;\nvarying vec3 vOP; varying float vS; varying vec3 vON; varying vec3 vSeed;\n' + s.vertexShader;
    s.vertexShader = rep(s.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
      vOP = position; vS = aS; vON = normal;
      #ifdef USE_INSTANCING
        vSeed = instanceMatrix[3].xyz;
      #else
        vSeed = vec3(0.0);
      #endif`);
    s.fragmentShader = HULL_PARS + s.fragmentShader;
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', '#include <map_fragment>\n hullPattern(); diffuseColor.rgb = hullAlb;');
    s.fragmentShader = rep(s.fragmentShader, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = hullRough;');
    s.fragmentShader = rep(s.fragmentShader, '#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = hullMetal;');
    s.fragmentShader = rep(s.fragmentShader, '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = hullBump(-vViewPosition, normal, vec2(dFdx(hullH), dFdy(hullH)));');
    s.fragmentShader = rep(s.fragmentShader, '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += hullEmis;');
    s.fragmentShader = rep(s.fragmentShader, '#include <lights_fragment_end>', `#include <lights_fragment_end>
      { float hs = max(reflectedLight.directSpecular.r, max(reflectedLight.directSpecular.g, reflectedLight.directSpecular.b));
        reflectedLight.directSpecular *= 1.0/(1.0 + hs/uGlint.x);
        float nv = smoothstep(0.04, 0.30, abs(dot(geometryNormal, geometryViewDir)));
        reflectedLight.directSpecular *= mix(uGlint.y, 1.0, nv);
        reflectedLight.indirectSpecular *= mix(0.45, 1.0, nv); }`);
  }, uni);
  m.userData.u = uni;
  return m;
}
// emissive (lights, glowing rings): a basic material whose colour may go far above 1
export function makeGlow(r, g, b) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
  m.color.setRGB(r, g, b);
  return patch(m);
}

// ---------- the station ------------------------------------------------------------------------
export function buildStation(scene) {
  const G = new THREE.Group(); G.position.y = W.Y0; scene.add(G);
  const rng = mulberry(7);
  const hull = makeHull({ pan: [11.0, 7.0, 0.5, 0], wear: [0.85, 0.35, 0.9, 1.0], art: [1.92, -72, 86, 1.0], louv: 0.80 });
  const hullDark = makeHull({ pan: [5.0, 3.2, 0.5, 0], wear: [0.45, 0.85, 0.6, 3.0], alb: [0.06, 0.064, 0.07] });
  const dome = makeHull({ pan: [13.0, 9.0, 0.5, 0], wear: [0.55, 0.5, 0.85, 5.0], alb: [0.085, 0.092, 0.10], art: [2.15, 88, 190, 0.55], louv: 0.55 });   // grilles on many dome panels, sooty round the pipes
  const box = makeHull({ pan: [5.0, 3.2, 0.5, 1], wear: [0.08, 0.7, 0.6, 9.0], alb: [0.055, 0.058, 0.062] });
  const metal = makeHull({ pan: [2.0, 1.4, 0.5, 1], wear: [0.4, 0.8, 0.3, 11.0], alb: [0.05, 0.052, 0.056] });
  const ledgeM = makeHull({ pan: [3.2, 1.6, 0.5, 0], wear: [0.7, 0.5, 0.7, 13.0], alb: [0.09, 0.094, 0.10], win: [0, 0, 9, 1.6], winC: [0, 0, 0, 0] });
  const add = (g, m, cast = true) => { const me = new THREE.Mesh(g, m); me.castShadow = cast; me.receiveShadow = true; G.add(me); return me; };

  // body: lower drum with the light rings, the overhang, lower lip, drum, upper ledge (bottom to top)
  const belly = makeHull({ env: 0.7, pan: [9.0, 6.0, 0.5, 0], wear: [0.5, 0.9, 0.7, 2.0], alb: [0.07, 0.075, 0.082] });
  add(lathe([[1, -104], [52, -104], [60, -102.5], [88, -101], [92, -99], [120, -98], [126, -96.5], [128, -93], [130, -89],
    [170, -88.5], [220, -87.5], [262, -85]], 320), belly);
  // the lower hub: a stepped inverted cone hanging under the belly, three tiers, each lip carrying a light ring
  add(lathe([[1, -152], [40, -152], [46, -150], [50, -144], [74, -141], [78, -137], [80, -130], [100, -127], [104, -122], [106, -116], [118, -113], [122, -108], [122, -101]], 240), belly);
  const body = [
    [262, -85], [271, -82], [273, -74], [262, -71],
    [258, -68], [261, -40], [263, -10], [263, 20], [261, 48], [257, 68],
  ];
  add(lathe(body, 320), hull);
  // ledges with lit window strips (the band of the upper and lower galleries)
  add(lathe([[257, 66], [270, 68], [272, 76], [270, 84], [252, 86], [244, 88]], 320), ledgeM);
  const galM = makeHull({ pan: [3.2, 1.6, 0.5, 0], wear: [0.6, 0.6, 0.5, 17.0], alb: [0.08, 0.085, 0.09], win: [2.2, 5.2, 7.5, 3.6], winC: [2.6, 2.2, 1.6, 0.55] });
  add(lathe([[266, -40], [267.5, -38], [267.5, -30], [266, -28]], 320), galM);
  add(lathe([[264, 30], [265.5, 32], [265.5, 40], [264, 42]], 320), galM);
  // dome: an ellipse with a stepped ring two thirds up, then the crown
  const domeP = [];
  for (let i = 0; i <= 40; i++) { const a = i / 40 * 34 * D2R; domeP.push([244 * Math.cos(a), 88 + 236 * Math.sin(a)]); }
  domeP.push([206, 222], [208, 228], [198, 231]);
  for (let i = 0; i <= 40; i++) { const a = (38 + i / 40 * 46) * D2R; domeP.push([238 * Math.cos(a) * 0.86, 88 + 236 * Math.sin(a) * 1.02]); }
  domeP.push([34, 330], [34, 342], [26, 344], [26, 380], [20, 382], [20, 420], [12, 422], [12, 470], [1, 472]);
  add(lathe(domeP, 320), dome);
  // thick service pipes climbing the dome on the side the hero camera sees (the reference's snaking conduits)
  {
    const pipes = [], clampsP = [];
    const onDome = (a, th, off) => { const r = a <= 34 ? 244 * Math.cos(a * D2R) : 238 * 0.86 * Math.cos(a * D2R), y = a <= 34 ? 88 + 236 * Math.sin(a * D2R) : 88 + 236 * 1.02 * Math.sin(a * D2R); return new THREE.Vector3((r + off) * Math.cos(th), y, (r + off) * Math.sin(th)); };
    const P = [[2.02, 9.5, 0.0], [2.12, 7.0, 1.3], [2.20, 5.0, 2.1], [1.90, 4.0, 0.7], [2.30, 8.0, 2.9], [1.80, 6.0, 1.7], [2.42, 5.5, 0.4]];
    for (const [th0, rad, ph] of P) {
      const pts = [];
      for (let i = 0; i <= 40; i++) { const a = -2 + i / 40 * 72; const th = th0 + 0.05 * Math.sin(a * 0.09 + ph) + (a > 50 ? (a - 50) * 0.004 : 0); pts.push(onDome(Math.max(a, 0), th, rad + 1.5 + (a < 0 ? -a * 3 : 0))); }
      pipes.push(tube(pts, rad, 96, 10));
      for (let i = 2; i < 40; i += 5) { const c = new THREE.TorusGeometry(rad + 0.8, 0.7, 6, 14); const p0 = pts[i], p1 = pts[i + 1]; c.lookAt(new THREE.Vector3().subVectors(p1, p0)); c.translate(p0.x, p0.y, p0.z); clampsP.push(c); }
    }
    add(mergeGeos(pipes), hullDark); add(mergeGeos(clampsP), metal);
  }
  // meridian ribs and parallel rings on the dome
  {
    const ribs = [], NR = 48;
    for (let k = 0; k < NR; k++) {
      const th = k / NR * Math.PI * 2 + 0.03, pts = [];
      for (let i = 0; i <= 24; i++) { const a = i / 24 * 80 * D2R, rr = (a < 36 * D2R ? 244 : 238 * 0.86) * Math.cos(a) + 1.3, yy = 88 + 236 * Math.sin(a) * (a < 36 * D2R ? 1 : 1.02); pts.push(new THREE.Vector3(rr * Math.cos(th), yy, rr * Math.sin(th))); }
      ribs.push(tube(pts, 1.25, 48, 4));
    }
    for (const a of [10, 22, 52, 66]) { const rr = (a < 36 ? 244 : 238 * 0.86) * Math.cos(a * D2R) + 1.0, yy = 88 + 236 * Math.sin(a * D2R) * (a < 36 ? 1 : 1.02); const g = new THREE.TorusGeometry(rr, 1.1, 6, 256); g.rotateX(Math.PI / 2); g.translate(0, yy, 0); ribs.push(g); }
    add(mergeGeos(ribs), metal);
  }
  // vertical frames round the drum, the structure the panels hang on
  {
    const fr = [];
    for (let k = 0; k < 36; k++) { const th = k / 36 * Math.PI * 2 + 0.05; const g = new THREE.BoxGeometry(2.2, 150, 3.2); g.rotateY(-th); g.translate(264.2 * Math.cos(th), -2, 264.2 * Math.sin(th)); fr.push(g); }
    add(mergeGeos(fr), hullDark);
  }
  // horizontal conduits round the drum and under the overhang, with clamps every few metres
  {
    const cd = [], cl = [];
    const ring = (r, y, pr, a0 = 0, a1 = Math.PI * 2) => { const g = new THREE.TorusGeometry(r, pr, 8, 384, a1 - a0); g.rotateX(Math.PI / 2); g.rotateY(-a0); g.translate(0, y, 0); cd.push(g);
      for (let a = a0; a < a1; a += 0.035) { const c = new THREE.BoxGeometry(pr * 2.8, pr * 2.8, 0.8); c.rotateY(-a); c.translate(r * Math.cos(a), y, r * Math.sin(a)); cl.push(c); } };
    ring(266.5, -52, 1.6); ring(266.8, -55.5, 1.1, 0.3, 4.2); ring(266.2, 58, 1.3, -1.0, 2.6); ring(250, -89.5, 1.4); ring(205, -89, 1.0, 0.5, 5.5);
    add(mergeGeos(cd), hullDark); add(mergeGeos(cl), metal, false);
  }
  // railings on the ledges
  {
    const rails = [];
    for (const [rr, yy] of [[270.5, 80], [270.5, 82.5], [271, -70.5], [244, 233], [244, 235.5]]) { const g = new THREE.TorusGeometry(rr, 0.22, 4, 384); g.rotateX(Math.PI / 2); g.translate(0, yy, 0); rails.push(g); }
    add(mergeGeos(rails), metal, false);
  }
  // pipes running over the dome on the left, down over the ledge and the drum, with clamps
  {
    const pipes = [], clamps = [];
    const run = (th0, dth, r0, lift, pr) => {
      const pts = [];
      for (let i = 0; i <= 30; i++) {
        const a = (78 - i / 30 * 78) * D2R, th = th0 + dth * (i / 30) ** 2;
        const rr = (a < 36 * D2R ? 244 : 238 * 0.86) * Math.cos(a) + lift + pr, yy = 88 + 236 * Math.sin(a) * (a < 36 * D2R ? 1 : 1.02) + lift * Math.sin(a);
        pts.push(new THREE.Vector3(rr * Math.cos(th), yy, rr * Math.sin(th)));
      }
      const thE = th0 + dth;
      pts.push(new THREE.Vector3((275 + pr) * Math.cos(thE), 76, (275 + pr) * Math.sin(thE)));
      for (const yy of [50, 0, -50]) pts.push(new THREE.Vector3((266 + pr + 3) * Math.cos(thE), yy, (266 + pr + 3) * Math.sin(thE)));
      pts.push(new THREE.Vector3((262 + pr) * Math.cos(thE), -86, (262 + pr) * Math.sin(thE)));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      pipes.push(new THREE.TubeGeometry(curve, 220, pr, 12, false));
      const L = curve.getLength();
      for (let s = 6; s < L; s += 16) { const p = curve.getPointAt(s / L), t = curve.getTangentAt(s / L); const c = new THREE.TorusGeometry(pr + 0.5, 0.55, 6, 16); c.lookAt(t); c.translate(p.x, p.y, p.z); clamps.push(c); }
    };
    const base = 154 * D2R;
    run(base, 0.02, 0, 3.0, 4.2); run(base + 0.035, 0.03, 0, 3.0, 3.4); run(base + 0.07, 0.035, 0, 2.6, 2.8); run(base - 0.05, -0.01, 0, 3.4, 3.0);
    run(base + 0.55, 0.06, 0, 2.6, 2.4); run(base - 0.9, 0.05, 0, 2.6, 2.6); run(-0.4, 0.04, 0, 2.4, 2.2); run(0.9, -0.05, 0, 2.6, 3.0);
    add(mergeGeos(pipes), hullDark); add(mergeGeos(clamps), metal, false);
  }
  // greebles: vents, boxes and tanks on the drum, the ledges and the dome
  {
    const N = 900, im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), box, N);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      const th = rng() * Math.PI * 2, zone = rng();
      let rr, yy, tilt = 0;
      if (zone < 0.38) { yy = -60 + rng() * 120; rr = 262.5; }
      else if (zone < 0.55) { yy = 89 + rng() * 2; rr = 248 + rng() * 18; tilt = -Math.PI / 2; }
      else if (zone < 0.85) { const a = (4 + rng() * 74) * D2R; rr = (a < 36 * D2R ? 244 : 238 * 0.86) * Math.cos(a); yy = 88 + 236 * Math.sin(a) * (a < 36 * D2R ? 1 : 1.02); tilt = -a; }
      else { const th2 = th; rr = 264; yy = 78 + rng() * 6; tilt = 0; }
      const w = 2 + rng() * rng() * 14, hgt = 1.5 + rng() * rng() * 8, d = 1.2 + rng() * 5;
      p.set(rr * Math.cos(th), yy, rr * Math.sin(th));
      e.set(0, -th, tilt, 'YZX'); q.setFromEuler(e);
      s.set(d, hgt, w);
      if (zone >= 0.38 && zone < 0.85) s.set(hgt * 0.6, d, w);
      m4.compose(p, q, s); im.setMatrixAt(i, m4);
    }
    im.castShadow = true; im.receiveShadow = true; G.add(im);
  }
  // big slot windows on the drum (lit, cold white), in four groups round the drum
  {
    const slots = [], frames = [];
    const groups = [[-0.32, 5], [1.40, 5], [2.6, 6], [3.9, 3], [-1.1, 4]];   // five tall windows face the hero camera, as in the reference
    for (const [th0, n] of groups) for (let k = 0; k < n; k++) {
      const th = th0 + k * 0.05;
      const g = new THREE.CapsuleGeometry(3.2, 20, 4, 12); g.scale(1, 1, 0.5); g.rotateY(-th + Math.PI / 2); g.translate(263.4 * Math.cos(th), 6, 263.4 * Math.sin(th)); slots.push(g);
      const f = new THREE.CapsuleGeometry(4.2, 20.5, 4, 12); f.scale(1, 1, 0.3); f.rotateY(-th + Math.PI / 2); f.translate(262.9 * Math.cos(th), 6, 262.9 * Math.sin(th)); frames.push(f);
    }
    add(mergeGeos(frames), metal);
    add(mergeGeos(slots), makeGlow(2.4, 3.0, 3.3), false);
  }
  // the glowing cyan rings on the underside of the lower drum
  const ringGlow = makeGlow(0.40, 3.4, 4.4);
  const ringCore = makeGlow(2.0, 4.2, 4.8);
  {
    const rings = [], cores = [];
    rings.push(lathe([[124, -98.6], [96, -99.6]], 320)); cores.push(lathe([[112, -99.2], [107, -99.4]], 320));
    rings.push(lathe([[86, -101.6], [64, -102.6]], 320)); cores.push(lathe([[77, -102.2], [73, -102.4]], 320));
    rings.push(lathe([[129.4, -95], [129.4, -91]], 320));
    // tier lips of the lower hub: thin bright bands, read as ellipses from below
    rings.push(lathe([[104.6, -125.5], [104.6, -123]], 240)); rings.push(lathe([[80.6, -133.5], [80.6, -131]], 200)); rings.push(lathe([[50.6, -147.5], [50.6, -145.5]], 160));
    cores.push(lathe([[96, -127.2], [86, -127.4]], 240)); cores.push(lathe([[70, -141.2], [60, -141.4]], 200));
    add(mergeGeos(rings), ringGlow, false); add(mergeGeos(cores), ringCore, false);
  }
  // the gantry under the belly: a ring deck of beams, struts down to two engine housings
  {
    const beams = [];
    const bar = (a, b, w, h) => { const d = new THREE.Vector3().subVectors(b, a), L = d.length(); const g = new THREE.BoxGeometry(w, h, L); g.lookAt(d); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); beams.push(g); };
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    const pol = (r, th, y) => V(r * Math.cos(th), y, r * Math.sin(th));
    const NS = 28;
    for (let k = 0; k < NS; k++) {
      const th = k / NS * Math.PI * 2, th2 = (k + 1) / NS * Math.PI * 2;
      bar(pol(50, th, -108), pol(182, th, -118), 2.6, 3.4);
      bar(pol(182, th, -118), pol(182, th2, -118), 2.0, 2.6);
      bar(pol(120, th, -113), pol(120, th2, -113), 1.6, 2.0);
      if (k % 4 === 0) bar(pol(182, th, -118), pol(215, th, -88), 1.4, 1.4);
      if (k % 2 === 0) bar(pol(120, th, -113), pol(182, th2, -118), 1.0, 1.0);
      if (k % 3 === 0) { bar(pol(182, th, -118), pol(182, th, -128), 1.2, 1.2); bar(pol(182, th, -128), pol(182, th2, -128), 0.8, 0.8); }
    }
    for (const sx of [-1, 1]) {
      const x = sx * 44;
      for (const [dx, dz] of [[-15, -15], [15, -15], [15, 15], [-15, 15]]) bar(V(x + dx * 2.4, -104, dz * 2.4), V(x + dx, -150, dz), 3.0, 3.0);
    }
    add(mergeGeos(beams), metal);
    // the two engines: mount, turbopumps and feed lines, combustion chamber, throat, a long bell with stiffening rings
    const eng = [], bellG = [], hot = [];
    const torus = (x, y, z, R, r) => { const t = new THREE.TorusGeometry(R, r, 8, 48); t.rotateX(Math.PI / 2); t.translate(x, y, z); return t; };
    for (const sx of [-1, 1]) {
      const x = sx * 44;
      const g2 = new THREE.BoxGeometry(46, 9, 46); g2.translate(x, -150, 0); eng.push(g2);
      // thrust frame: a cone of struts from the mount plate onto the chamber head
      for (let k = 0; k < 8; k++) { const th = k / 8 * Math.PI * 2; const a = new THREE.Vector3(x + 20 * Math.cos(th), -154, 20 * Math.sin(th)), b = new THREE.Vector3(x + 12 * Math.cos(th + 0.4), -170, 12 * Math.sin(th + 0.4)); const d = new THREE.Vector3().subVectors(b, a), L = d.length(); const c = new THREE.CylinderGeometry(0.9, 0.9, L, 8); c.translate(0, L / 2, 0); c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); c.translate(a.x, a.y, a.z); eng.push(c); }
      // injector dome + chamber + convergent section to the throat
      const ch = lathe([[0.1, -166], [8, -167], [12.5, -170], [13.5, -174], [13.5, -194], [12.6, -198], [9.5, -203], [7.6, -206], [7.4, -208]].reverse(), 48); ch.translate(x, 0, 0); eng.push(ch);
      eng.push(torus(x, -176, 0, 13.9, 0.8), torus(x, -186, 0, 13.9, 0.8), torus(x, -195, 0, 13.2, 0.7));
      // two turbopumps beside the chamber, with feed lines curling into the chamber head
      for (const sz of [-1, 1]) {
        const tp = lathe([[0.1, -157], [4.8, -158], [5.4, -161], [5.4, -178], [4.2, -181], [2.0, -183]].reverse(), 20); tp.translate(x + sx * 4, 0, sz * 21); eng.push(tp);
        const ex = new THREE.CylinderGeometry(1.6, 1.6, 26, 10); ex.translate(x + sx * 4, -196, sz * 21); eng.push(ex);   // turbine exhaust
        const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(x + sx * 4, -170, sz * 16), new THREE.Vector3(x + sx * 2, -165, sz * 12), new THREE.Vector3(x, -164, sz * 6), new THREE.Vector3(x, -166.5, sz * 1.5)]);
        eng.push(new THREE.TubeGeometry(curve, 16, 1.5, 8, false));
        const c2 = new THREE.CatmullRomCurve3([new THREE.Vector3(x + sx * 4, -178, sz * 16), new THREE.Vector3(x + sx * 7, -190, sz * 12), new THREE.Vector3(x + sx * 9, -203, sz * 8), new THREE.Vector3(x + sx * 10, -212, sz * 9.5)]);
        eng.push(new THREE.TubeGeometry(c2, 16, 0.9, 8, false));   // coolant manifold feed to the bell
      }
      // bell nozzle: a long parabolic bell (outer skin) with stiffening hoops and the coolant manifold near the throat
      const prof = []; for (let i = 0; i <= 16; i++) { const u = i / 16, y = -208 - 30 * u, r = 7.4 + 12.1 * Math.pow(u, 0.62); prof.push([r + 0.6, y]); }
      prof.push([19.9, -238.4]);
      const bl = lathe(prof.reverse(), 56); bl.translate(x, 0, 0); bellG.push(bl);
      bellG.push(torus(x, -211, 0, 10.6, 1.0), torus(x, -219, 0, 14.4, 0.6), torus(x, -227, 0, 16.9, 0.6), torus(x, -235, 0, 18.9, 0.7), torus(x, -238.2, 0, 19.6, 0.5));
      // inner wall of the bell, hot from the plume: brightest at the throat
      const ip = []; for (let i = 16; i >= 0; i--) { const u = i / 16, y = -208 - 30 * u, r = 7.4 + 12.1 * Math.pow(u, 0.62); ip.push([r, y]); }
      const ib = lathe(ip, 56); ib.translate(x, 0, 0); hot.push(ib);
    }
    add(mergeGeos(eng), hullDark);
    add(mergeGeos(bellG), metal);
    const ig = makeGlow(1.6, 3.2, 6.0); ig.side = THREE.DoubleSide; add(mergeGeos(hot), ig, false);
  }
  // nozzle mouths (the plumes start here)
  const jetN = [new THREE.Vector3(-44, W.Y0 - 238, 0), new THREE.Vector3(44, W.Y0 - 238, 0)];
  // hanging service arms with claws
  {
    const parts = [];
    const cyl = (a, b, r) => { const d = new THREE.Vector3().subVectors(b, a), L = d.length(); const g = new THREE.CylinderGeometry(r, r, L, 12); g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate(a.x, a.y, a.z); return g; };
    const sph = (p, r) => { const g = new THREE.SphereGeometry(r, 12, 8); g.translate(p.x, p.y, p.z); return g; };
    const arm = (th, rr, l1, l2, out, down) => {
      const a = new THREE.Vector3(rr * Math.cos(th), -118, rr * Math.sin(th));
      const dirO = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
      const b = a.clone().addScaledVector(dirO, l1 * out).add(new THREE.Vector3(0, -l1 * down, 0));
      const c = b.clone().addScaledVector(dirO, -l2 * 0.25).add(new THREE.Vector3(0, -l2, 0));
      parts.push(sph(a, 6), cyl(a, b, 3.4), sph(b, 5), cyl(b, c, 2.6), sph(c, 3.6));
      const side = new THREE.Vector3(-Math.sin(th), 0, Math.cos(th));
      for (const sgn of [-1, 1]) { const d1 = c.clone().addScaledVector(side, sgn * 7).add(new THREE.Vector3(0, -8, 0)); const d2 = d1.clone().addScaledVector(side, -sgn * 3).add(new THREE.Vector3(0, -9, 0)); parts.push(cyl(c, d1, 1.2), cyl(d1, d2, 1.0)); }
    };
    arm(0.55, 150, 62, 50, 0.45, 0.85); arm(2.3, 160, 52, 58, 0.4, 0.9); arm(-0.75, 165, 48, 44, 0.6, 0.8); arm(-2.4, 170, 62, 50, 0.5, 0.9); arm(1.25, 120, 40, 46, 0.3, 0.95);
    add(mergeGeos(parts), hullDark);
  }
  // cables sagging from the overhang: long loops toward the clouds, back up to the gantry
  {
    const cab = [];
    const r2 = mulberry(31);
    for (let k = 0; k < 34; k++) {
      const th = r2() * Math.PI * 2, th2 = th + (r2() - 0.5) * 0.7;
      const ra = 170 + r2() * 90, rb = 100 + r2() * 80;
      const A = new THREE.Vector3(ra * Math.cos(th), -88.5, ra * Math.sin(th));
      const B = new THREE.Vector3(rb * Math.cos(th2), -118, rb * Math.sin(th2));
      const sag = 30 + r2() * r2() * 230 + (k % 3 === 0 ? 70 : 0), pts = [];   // long loops reaching down toward the jets, as in the reference
      for (let i = 0; i <= 28; i++) { const s = i / 28; const p = A.clone().lerp(B, s); p.y -= sag * 4 * s * (1 - s) * (0.9 + 0.1 * Math.sin(s * 9 + k)); pts.push(p); }
      cab.push(tube(pts, 0.55 + r2() * 0.9, 72, 6));
    }
    add(mergeGeos(cab), metal);
  }
  // ---- detail pass from the reference ----
  {
    const P = [], M2 = [], cyl = (a, b, r, seg = 12) => { const d = new THREE.Vector3().subVectors(b, a), L = d.length(); const g = new THREE.CylinderGeometry(r, r, L, seg); g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate(a.x, a.y, a.z); return g; };
    const sph = (p, r) => { const g = new THREE.SphereGeometry(r, 16, 10); g.translate(p.x, p.y, p.z); return g; };
    const ring = (rr, yy, r) => { const g = new THREE.TorusGeometry(rr, r, 6, 360); g.rotateX(Math.PI / 2); g.translate(0, yy, 0); return g; };
    const onDome = (a, th, off) => { const r = a <= 34 ? 244 * Math.cos(a * D2R) : 238 * 0.86 * Math.cos(a * D2R), y = a <= 34 ? 88 + 236 * Math.sin(a * D2R) : 88 + 236 * 1.02 * Math.sin(a * D2R); return new THREE.Vector3((r + off) * Math.cos(th), y, (r + off) * Math.sin(th)); };
    const V = (r, th, y) => new THREE.Vector3(r * Math.cos(th), y, r * Math.sin(th));
    // walkway round the dome base: grating deck, double rail, posts
    P.push(lathe([[244, 89], [262, 89], [262, 90.6], [244, 90.6]], 320));
    M2.push(ring(261.5, 95.5, 0.35), ring(261.5, 92.8, 0.25));
    for (let k = 0; k < 260; k++) { const th = k / 260 * Math.PI * 2; M2.push(cyl(V(261.5, th, 90.6), V(261.5, th, 95.8), 0.28, 5)); }
    // a bundle of thin pipes climbing the dome beside the big ones (left, as in the reference)
    for (let k = 0; k < 12; k++) {
      const th0 = 2.08 + k * 0.016, rad = 1.2 + (k % 3) * 0.45, pts = [];
      for (let i = 0; i <= 30; i++) { const a = i / 30 * (48 + (k % 4) * 5); pts.push(onDome(a, th0 + 0.02 * Math.sin(a * 0.05 + k), 3 + rad)); }
      P.push(tube(pts, rad, 80, 8));
      for (let i = 4; i < 30; i += 6) { const c = new THREE.TorusGeometry(rad + 0.5, 0.35, 5, 10); c.lookAt(new THREE.Vector3().subVectors(pts[i + 1], pts[i])); c.translate(pts[i].x, pts[i].y, pts[i].z); M2.push(c); }
    }
    // the big riser: down the drum from the dome pipes, with elbows and flanges
    { const th = 2.02, r = 263 + 11; const a = V(r, th, 18), b = V(r, th, 80), c = onDome(0, th, 11);
      P.push(cyl(a, b, 9.5, 20), sph(b, 11), cyl(b, c, 9.5, 20), sph(V(r, th, 18), 11), cyl(V(r, th, 18), V(r - 30, th, 8), 8, 16));
      for (let y = 26; y < 80; y += 11) M2.push((() => { const t = new THREE.TorusGeometry(10.4, 1.2, 6, 24); t.rotateX(Math.PI / 2); t.translate(r * Math.cos(th), y, r * Math.sin(th)); return t; })());
      const th2 = 2.14, r2 = 263 + 7; P.push(cyl(V(r2, th2, -40), V(r2, th2, 84), 5.5, 16), sph(V(r2, th2, -40), 7), sph(V(r2, th2, 84), 6.5));
      for (let y = -30; y < 84; y += 12) M2.push((() => { const t = new THREE.TorusGeometry(6.2, 0.9, 6, 20); t.rotateX(Math.PI / 2); t.translate(r2 * Math.cos(th2), y, r2 * Math.sin(th2)); return t; })()); }
    // the underside deck: a grating ring out to the pods, radial girders, a railing at its rim
    P.push(lathe([[262, -99.5], [300, -99.5], [300, -97.5], [262, -97.5]], 320));   // outer walkway only: the open truss inside keeps the cyan rings in view
    for (let k = 0; k < 48; k++) { const th = k / 48 * Math.PI * 2; P.push(cyl(V(140, th, -101), V(302, th, -101), 1.6, 6)); P.push(cyl(V(262, th, -101), V(150, th, -118), 1.1, 6)); }
    M2.push(ring(299, -93, 0.3), ring(299, -95.5, 0.25));
    for (let k = 0; k < 300; k++) { const th = k / 300 * Math.PI * 2; M2.push(cyl(V(299, th, -97.5), V(299, th, -92.8), 0.25, 5)); }
    // a machinery block between the engines, with feed pipes
    { const b = new THREE.BoxGeometry(30, 46, 58); b.translate(0, -175, 0); P.push(b); const c = new THREE.BoxGeometry(18, 20, 22); c.translate(0, -207, 16); P.push(c); const c2 = new THREE.BoxGeometry(18, 16, 18); c2.translate(0, -205, -18); P.push(c2);
      for (const z of [-22, -8, 8, 22]) P.push(cyl(new THREE.Vector3(-15, -165 + (z % 3), z), new THREE.Vector3(-30, -172, z * 1.1), 2.2, 10), cyl(new THREE.Vector3(15, -168, z), new THREE.Vector3(30, -174, z * 1.1), 2.2, 10)); }
    // the big articulated arms (right one dominant, as in the reference): upper arm, hydraulic ram, elbow, forearm, claw
    const bigArm = (th, rr, k) => {
      const dO = new THREE.Vector3(Math.cos(th), 0, Math.sin(th)), side = new THREE.Vector3(-Math.sin(th), 0, Math.cos(th));
      const a = V(rr, th, -116), b = a.clone().addScaledVector(dO, 70 * k).add(new THREE.Vector3(0, -88 * k, 0)), c = b.clone().addScaledVector(dO, -52 * k).add(new THREE.Vector3(0, -40 * k, 0));
      P.push(sph(a, 9 * k), cyl(a, b, 5.6 * k, 16), sph(b, 10 * k), cyl(b, c, 4.6 * k, 16), sph(c, 6.5 * k));
      const disc = new THREE.CylinderGeometry(12 * k, 12 * k, 5 * k, 24); disc.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), side)); disc.translate(b.x, b.y, b.z); P.push(disc);
      const r0 = a.clone().addScaledVector(dO, 22 * k).add(new THREE.Vector3(0, 10 * k, 0)).addScaledVector(side, 9 * k), r1 = a.clone().lerp(b, 0.62).addScaledVector(side, 9 * k);
      P.push(cyl(r0, r0.clone().lerp(r1, 0.55), 3.2 * k, 12)); M2.push(cyl(r0.clone().lerp(r1, 0.5), r1, 1.6 * k, 10));
      for (const sg of [-1, 1]) { const d1 = c.clone().addScaledVector(side, sg * 9 * k).add(new THREE.Vector3(0, -10 * k, 0)), d2 = d1.clone().addScaledVector(side, -sg * 4 * k).add(new THREE.Vector3(0, -11 * k, 0)); P.push(cyl(c, d1, 1.8 * k, 8), cyl(d1, d2, 1.5 * k, 8)); }
      for (let i = 0; i < 5; i++) M2.push(cyl(a.clone().addScaledVector(side, -6 * k).lerp(b, i / 5), a.clone().addScaledVector(side, -6 * k).lerp(b, (i + 1) / 5), 0.9 * k, 6));
    };
    bigArm(0.62, 112, 1.0); bigArm(2.42, 118, 0.72);
    add(mergeGeos(P), hullDark); add(mergeGeos(M2), metal);
  }
  // pods: spheres with a gallery ring of lit windows
  const pods = [];
  const podM = makeHull({ env: 0.55, pan: [7.0, 4.6, 0.5, 2], wear: [0.75, 0.6, 0.8, 21.0], alb: [0.075, 0.079, 0.085], win: [-3.0, 3.5, 6.0, 3.2], winC: [3.0, 2.7, 2.2, 0.7] });
  const podM2 = makeHull({ env: 0.55, pan: [7.0, 4.6, 0.5, 2], wear: [0.85, 0.6, 0.8, 23.0], alb: [0.075, 0.079, 0.085], win: [16.0, 19.0, 6.5, 3.0], winC: [2.2, 2.6, 3.0, 0.5] });
  const pod = (x, y, z, R, mat) => {
    const g = new THREE.SphereGeometry(R, 96, 64); g.translate(x, y, z);
    add(g, mat);
    for (const [dy, dr] of [[0, 3.0], [R * 0.2, 1.2], [R * 0.42, 1.4], [R * 0.66, 1.4], [-R * 0.3, 1.2], [-R * 0.62, 1.6]]) { const rr = Math.sqrt(R * R - dy * dy) + dr; const t = new THREE.TorusGeometry(rr, 1.6, 8, 160); t.rotateX(Math.PI / 2); t.translate(x, y + dy, z); add(t, metal); }
    pods.push(new THREE.Vector3(x, y + W.Y0, z));
  };
  pod(-300, -40, 215, 70, podM);
  // the right-hand pod is a glossy observation bubble (the reference's mirror sphere): dark glass under metal bands
  const glassM = new THREE.MeshStandardMaterial({ color: 0x1a2430, metalness: 0.95, roughness: 0.10, envMapIntensity: 3.2 }); patch(glassM);
  pod(200, -14, 235, 56, glassM);
  pod(330, -80, -150, 78, podM);
  // struts and walkways from the pods to the drum
  {
    const st = [];
    const cyl = (a, b, r) => { const d = new THREE.Vector3().subVectors(b, a), L = d.length(); const g = new THREE.CylinderGeometry(r, r, L, 10); g.translate(0, L / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate(a.x, a.y, a.z); return g; };
    const V = (x, y, z) => new THREE.Vector3(x, y, z);
    st.push(cyl(V(-300, -10, 215), V(-226, 10, 140), 4), cyl(V(-300, -58, 215), V(-232, -62, 146), 3), cyl(V(-262, -100, 190), V(-150, -110, 100), 2.2));
    st.push(cyl(V(-372, -40, 215), V(-150, -86, 150), 1.6), cyl(V(-372, -43, 215), V(-150, -89, 150), 1.6));
    st.push(cyl(V(200, -14, 235), V(160, -14, 205), 5), cyl(V(190, 20, 230), V(150, 40, 205), 2.6));
    st.push(cyl(V(330, -80, -150), V(225, -60, -130), 4.5), cyl(V(330, -40, -150), V(228, 10, -128), 3));
    add(mergeGeos(st), metal);
  }
  // crown at the top: stacked drums, antenna masts
  {
    const cr = [];
    cr.push(lathe([[30, 470], [30, 500], [22, 504], [22, 540], [8, 545], [8, 610], [1, 612]], 96));
    add(mergeGeos(cr), hull);
  }

  // lattice masts through the pods (from inside the clouds up into the night), with red beacons
  const masts = buildMasts(G, [[-300, 215, -560, 560], [330, -150, -560, 640]], metal);

  // lights of the station itself
  const ringL = new THREE.PointLight(0x40d8ff, 4.4e3, 800, 1.6); ringL.position.set(0, -112, 0); G.add(ringL);
  const jetL = new THREE.PointLight(0x9cc8ff, 2.6e4, 1400, 1.6); jetL.position.set(0, -280, 0); G.add(jetL);
  const winL = new THREE.PointLight(0xd8e8ff, 2.0e3, 240, 1.6); winL.position.set(285 * Math.cos(-0.24), 6, 285 * Math.sin(-0.24)); G.add(winL);
  return {
    group: G, jetN, pods, ringGlow, jetL, ringL, masts,
    beacons: masts.beacons,
    update(t) {
      const fl = 1 + 0.06 * Math.sin(t * 31) + 0.04 * Math.sin(t * 57 + 1.3);
      jetL.intensity = 1.6e4 * U.uJets.value.x * fl * (1 + 0.35 * U.uJets.value.z);
      ringGlow.color.setRGB(0.5, 3.6, 4.6).multiplyScalar(0.92 + 0.08 * Math.sin(t * 1.7));
    },
  };
}

// lattice masts: legs + bracing as one instanced box, beacons as pixel-sized glowing points
function buildMasts(G, list, mat) {
  const parts = [];
  const beacons = [];
  for (const [x, z, y0, y1] of list) {
    const w = 17, seg = 15;
    const legs = [[-w / 2, -w / 2], [w / 2, -w / 2], [w / 2, w / 2], [-w / 2, w / 2]];
    for (const [lx, lz] of legs) parts.push([x + lx, (y0 + y1) / 2, z + lz, 1.6, y1 - y0, 1.6, 0, 0]);
    for (let y = y0; y < y1; y += seg) {
      for (let k = 0; k < 4; k++) {
        const a = legs[k], b = legs[(k + 1) % 4];
        const mx = x + (a[0] + b[0]) / 2, mz = z + (a[1] + b[1]) / 2, yaw = Math.atan2(b[1] - a[1], b[0] - a[0]);
        parts.push([mx, y, mz, w, 0.9, 0.9, yaw, 0]);
        parts.push([mx, y + seg / 2, mz, Math.hypot(w, seg), 0.7, 0.7, yaw, Math.atan2(seg, w) * (k % 2 ? 1 : -1)]);
      }
    }
    for (let yb = y1 - 2; yb > y0 + 400; yb -= 170) for (const [lx, lz] of [[-w / 2 - 1, -w / 2 - 1], [w / 2 + 1, w / 2 + 1]]) beacons.push([x + lx, yb + W.Y0, z + lz]);
    beacons.push([x, y1 + 8 + W.Y0, z]);
    parts.push([x, y1 + 4, z, 0.6, 10, 0.6, 0, 0]);
  }
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, parts.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  parts.forEach((p, i) => { e.set(0, -p[6], p[7], 'YZX'); q.setFromEuler(e); m4.compose(new THREE.Vector3(p[0], p[1], p[2]), q, new THREE.Vector3(p[3], p[4], p[5])); im.setMatrixAt(i, m4); });
  im.castShadow = true; im.receiveShadow = true; G.add(im);
  return { beacons };
}

// pixel-sized glowing points (beacons, distant nav lights): constant size on screen, blink as a pure function of time
export function makeBeacons(parent, list, steady = 0, size = 1) {
  const n = list.length, pos = new Float32Array(n * 3), ph = new Float32Array(n), col = new Float32Array(n * 3);
  list.forEach((b, i) => { pos.set(b.slice(0, 3), i * 3); ph[i] = b[3] ?? (i * 0.37) % 1; col.set(b[4] || [1.0, 0.10, 0.04], i * 3); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime, uPx: { value: 1 }, uGain: { value: 1 }, uSteady: { value: steady }, uSize: { value: size } },
    vertexShader: `attribute float aPh; attribute vec3 aCol; uniform float uTime, uPx, uSteady, uSize; varying vec3 vC; varying float vA;
      void main(){ vec4 mv = modelViewMatrix*vec4(position, 1.0); gl_Position = projectionMatrix*mv;
        float ph = fract(uTime*0.55 + aPh); float on = mix(smoothstep(0.0, 0.04, ph)*(1.0 - smoothstep(0.16, 0.34, ph)), 1.0, uSteady);
        vC = aCol*(0.45 + 0.55*on); float d = -mv.z; vA = 1.0;
        gl_PointSize = uPx*uSize*mix(4.5 + 5.0*on, 120.0, uSteady)*clamp(1100.0/d, 0.8, 2.4); }`,
    fragmentShader: `uniform float uGain, uSteady; varying vec3 vC; varying float vA; void main(){ vec2 p = gl_PointCoord*2.0 - 1.0; float r = dot(p, p);
      float a = uSteady > 0.5 ? exp(-r*320.0) + 0.035*exp(-r*30.0) + 0.10*exp(-p.y*p.y*3200.0)*pow(max(1.0 - abs(p.x), 0.0), 2.5) : exp(-r*4.5);   // steady lamps: hot core, halo and a horizontal anamorphic streak
      gl_FragColor = vec4(vC*a*34.0*uGain, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 10; parent.add(pts);
  return m;
}
