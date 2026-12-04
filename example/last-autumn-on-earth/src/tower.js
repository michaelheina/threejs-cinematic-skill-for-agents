import * as THREE from 'three';
import { patch, rep, mulberry } from './core.js';
import { NOISE } from './glsl.js';

// ---------------------------------------------------------------------------------
// Procedural hull material: panel seams, tint variation, rain streaks, rust, windows.
// All in object space so it stays crisp at any distance (no texture maps).
// ---------------------------------------------------------------------------------
const HULL_PARS = /* glsl */`
varying vec3 vOP; varying vec3 vONr;
uniform vec4 uHullC;   // drip lines below two ring heights (0 = none)
uniform vec4 uHullA;   // panel w, panel h, ref radius, seed
uniform vec4 uHullB;   // mode (0 cylinder, 1 deck, 2 planar), streaks, rust, feature (1 trunk, 2 saucer, 3 booster)
${NOISE}
vec3 hullPerturb(vec3 sp, vec3 sn, vec2 dH, float fd){
  vec3 sx = normalize(dFdx(sp)), sy = normalize(dFdy(sp));
  vec3 r1 = cross(sy, sn), r2 = cross(sn, sx);
  float det = dot(sx, r1) * fd;
  return normalize(abs(det)*sn - sign(det)*(dH.x*r1 + dH.y*r2));
}`;

const HULL_MAIN = /* glsl */`
float hRough = 1.0, hMetal = 0.0, hH = 0.0, hAO = 1.0; vec3 hEmis = vec3(0.0);
{
  vec3 P = vOP; float seed = uHullA.w;
  float pxm = length(fwidth(P))*0.75 + 1e-4;
  float ang = atan(P.x, P.z), rr = uHullA.z;
  vec2 size = uHullA.xy, q, cs, flow;
  if (uHullB.x < 0.5) {
    float n = max(4.0, floor(6.2832*rr/size.x)), row = floor(P.y/size.y);
    q = vec2((ang/6.2832 + 0.5)*n + 0.5*mod(row, 2.0) + hash11(row + seed)*0.3, P.y/size.y);
    cs = vec2(6.2832*rr/n, size.y); flow = vec2(ang*rr, P.y);
  } else if (uHullB.x < 1.5) {
    float r = length(P.xz), ir = floor(r/size.y), n = max(6.0, floor(6.2832*(ir + 0.5)*size.y/size.x));
    q = vec2((ang/6.2832 + 0.5)*n + hash11(ir + seed)*5.0, r/size.y);
    cs = vec2(6.2832*r/n, size.y); flow = vec2(ang*max(r, 6.0), r);
  } else { q = (P.xy + P.z*0.61)/size; cs = size; flow = P.xy + P.z*0.37; }
  vec2 id = floor(q), f = fract(q);
  float rnd = hash21(id + seed*17.0);
  vec2 e2 = min(f, 1.0 - f)*cs; float de = min(e2.x, e2.y);
  if (rnd > 0.5) {
    vec2 f2 = fract(f*2.0), d2 = min(f2, 1.0 - f2)*cs*0.5;
    bool quad = rnd > 0.78;
    de = min(de, (quad ? min(d2.x, d2.y) : d2.y) + 0.012);
    rnd = fract(rnd*7.3 + floor(f.y*2.0)*0.37 + (quad ? floor(f.x*2.0)*0.21 : 0.0));
  }
  float lw = 0.03;
  float seam = (1.0 - smoothstep(lw, lw + pxm, de)) * clamp(2.6*lw/pxm, 0.0, 1.0);
  float big = fbm3(P*0.07 + seed);
  float st1 = smoothstep(0.50, 0.82, fbm2(vec2(flow.x*1.1, flow.y*0.05) + seed*3.7));
  float st2 = smoothstep(0.55, 0.90, fbm2(vec2(flow.x*3.6, flow.y*0.13) + 9.0 + seed));
  float rust = smoothstep(0.60, 0.74, fbm3(P*0.42 + 13.0 + seed)*0.8 + seam*0.25 + st1*0.15) * uHullB.z;
  vec3 alb = diffuseColor.rgb * mix(0.90, 1.07, rnd) * mix(0.88, 1.07, big);
  alb = mix(alb, alb*vec3(0.70, 0.62, 0.50), clamp(st1*0.8 + st2*0.35, 0.0, 1.0) * uHullB.y);
  alb = mix(alb, vec3(0.34, 0.16, 0.065), rust*0.82);
  alb *= 1.0 - seam*0.55;
  // years of weather (after the soot-and-rain wash in nolarth's Galata Tower): grime runs down from the top seam of every
  // panel in thin drips of random length, the lowest few metres carry splashed dirt, and blown sand settles on every
  // upward-facing surface
  {
    float below = (1.0 - f.y)*cs.y;                                                  // metres under the panel's top seam
    float col = vnoise2(vec2(flow.x*1.6, id.y*3.1 + seed)) * 0.7 + vnoise2(vec2(flow.x*4.0, id.y*1.7 + seed))*0.3;
    float dl = 0.5 + 2.6*hash21(vec2(floor(flow.x*1.6), id.y) + seed);
    float drip = smoothstep(0.48, 0.66, col)*smoothstep(dl, 0.0, below)*(1.0 - smoothstep(0.15, 0.6, pxm));
    alb = mix(alb, alb*vec3(0.50, 0.44, 0.38), drip*0.75);
    float rustRun = smoothstep(0.58, 0.78, vnoise2(vec2(flow.x*1.1, id.y + 31.0 + seed)))*smoothstep(dl*1.8, 0.0, below)*uHullB.z;
    alb = mix(alb, alb*vec3(0.66, 0.38, 0.21), rustRun*0.85);
    // v3.7: thin orange bleeds from the seams and rivet lines, a hand-span apart, fading down the panel
    float bleed = smoothstep(0.62, 0.80, vnoise2(vec2(flow.x*7.5, id.y*2.3 + 11.0 + seed)))*smoothstep(dl*0.9, 0.0, below)*(1.0 - smoothstep(0.08, 0.3, pxm));
    alb = mix(alb, alb*vec3(0.80, 0.50, 0.30), bleed*0.7*uHullB.z);
    float base = smoothstep(3.2, 0.0, P.y)*(0.55 + 0.45*vnoise2(flow*vec2(1.3, 0.8) + seed));
    alb = mix(alb, alb*vec3(0.66, 0.56, 0.44), base*0.55);
    float up = smoothstep(0.35, 0.85, normalize(vONr).y)*smoothstep(0.35, 0.7, vnoise2(flow*0.9 + 5.0 + seed));
    alb = mix(alb, vec3(0.62, 0.52, 0.37)*(0.9 + 0.2*big), up*0.65);
    hRough = mix(hRough, 1.4, max(drip*0.4, up*0.6));
  }
  hRough = mix(1.0 + (rnd - 0.5)*0.25 + st1*0.15, 1.5, rust);
  hH = -seam*0.045 + big*0.02 + rust*0.006;

  if (uHullB.w > 0.5 && uHullB.w < 1.5) {
    // tower trunk: arched windows in columns, plus one tall louvred service channel
    float n = 14.0, cu = (ang/6.2832 + 0.5)*n, ci = floor(cu), fx = (fract(cu) - 0.5)*(6.2832*rr/n);
    float ry = (P.y - 31.0)/8.6, ri = floor(ry), fy = (fract(ry) - 0.5)*8.6;
    float sel = hash21(vec2(ci, ri) + 5.0);
    float on = step(0.36, sel) * step(31.0, P.y);
    bool louv = abs(ci - 5.0) < 0.5 && P.y > 31.0;
    if (louv) {
      float m = smoothstep(1.75 + pxm, 1.75 - pxm, abs(fx));
      float sl = fract(P.y/0.95);
      float slot = smoothstep(0.0, 0.08, sl) * smoothstep(0.52, 0.44, sl);
      alb = mix(alb, mix(alb*1.04, vec3(0.035, 0.035, 0.04), slot), m);
      hH += m * (slot*-0.10 + (1.0 - smoothstep(1.55, 1.75, abs(fx)))*0.03);
      hRough = mix(hRough, 0.8, m*slot);
    } else {
      vec2 wp = vec2(abs(fx), fy);
      float sd = wp.y > 1.1 ? length(vec2(wp.x, wp.y - 1.1)) - 0.78 : max(wp.x - 0.78, -2.3 - wp.y);
      float glass = on * smoothstep(pxm, -pxm, sd);
      float frame = on * smoothstep(0.34 + pxm, 0.34, sd) * (1.0 - glass);
      float bars = max(smoothstep(0.07 + pxm, 0.07, abs(fx)), smoothstep(0.07 + pxm, 0.07, abs(fract(fy/1.15) - 0.5)*1.15));
      glass *= 1.0 - bars*0.85;
      alb = mix(alb, alb*1.07, frame);
      alb = mix(alb, vec3(0.02, 0.024, 0.03), glass);
      hRough = mix(hRough, 0.16, glass);
      hH += frame*0.035 - glass*0.05;
      float lit = step(0.82, sel) * glass;
      hEmis += vec3(1.0, 0.70, 0.36) * lit * (1.6 + 0.9*hash21(vec2(ci, ri)));
      float sill = on * smoothstep(1.0, 0.5, abs(fx)) * smoothstep(-5.2, -2.5, fy) * step(fy, -2.3);
      alb = mix(alb, alb*vec3(0.66, 0.58, 0.47), sill*0.42);
    }
    // rain-borne dirt running down from each ring band
    float bd = mod(41.3 - P.y, 11.5);
    float drip = smoothstep(6.5, 0.4, bd) * smoothstep(0.30, 0.72, fbm2(vec2(flow.x*2.3, floor((P.y + 4.7)/11.5)*5.0 + 3.0)));
    alb = mix(alb, alb*vec3(0.60, 0.52, 0.42), drip*0.55);
    hRough += drip*0.2;
    hAO = mix(0.56, 1.0, smoothstep(24.0, 64.0, P.y));
  } else if (uHullB.w > 1.5 && uHullB.w < 2.5) {
    // saucer: band of viewports under the rim
    float band = smoothstep(-5.25, -5.05, P.y) * smoothstep(-2.75, -2.95, P.y);
    float n = floor(6.2832*36.0/2.3), cu = (ang/6.2832 + 0.5)*n, ci = floor(cu), fx = (fract(cu) - 0.5)*2.3;
    float glass = band * smoothstep(0.62 + pxm, 0.62, abs(fx)) * smoothstep(-5.0, -4.85, P.y) * smoothstep(-3.0, -3.15, P.y);
    alb = mix(alb, alb*vec3(0.62, 0.58, 0.52), band*(1.0 - glass));
    alb = mix(alb, vec3(0.035, 0.045, 0.055), glass);
    hRough = mix(hRough, 0.14, glass);
    float lit = step(0.70, hash11(ci + 3.0)) * glass;
    hEmis += vec3(1.0, 0.72, 0.40) * lit * 1.7;
    hH -= glass*0.04;
    hAO = P.y < -2.0 ? mix(0.42, 1.0, smoothstep(-13.0, -2.6, P.y)) * mix(0.75, 1.0, smoothstep(14.0, 36.0, length(P.xz))) : 1.0;
  } else if (uHullB.w > 2.5 && uHullB.w < 3.5) {
    // booster: access door at the foot + maintenance band
    vec2 dp = vec2(ang*rr, P.y - 2.3);
    float sd = max(abs(dp.x) - 0.95, abs(dp.y) - 1.7);
    float door = smoothstep(pxm, -pxm, sd), fr = smoothstep(0.22 + pxm, 0.22, sd) * (1.0 - door);
    alb = mix(alb, alb*vec3(0.50, 0.46, 0.40), door);
    alb = mix(alb, alb*1.06, fr);
    hH += fr*0.03 - door*0.05;
    // contact shade at the deck, and the side facing the trunk sits in the cluster's shade
    float inward = mix(0.50, 1.0, smoothstep(-0.95, 0.30, normalize(vONr).z));
    hAO = mix(0.55, 1.0, smoothstep(0.0, 4.5, P.y)) * mix(inward, 1.0, smoothstep(34.0, 50.0, P.y));
  } else if (uHullB.w > 3.5 && uHullB.w < 4.5) {
    hAO = mix(0.52, 1.0, smoothstep(1.0, 27.0, P.y));                                                        // flared bell
  } else if (uHullB.w > 4.5 && uHullB.w < 5.5) {
    hAO = mix(0.58, 1.0, smoothstep(12.5, 25.0, P.x)) * mix(0.72, 1.0, smoothstep(0.5, 5.0, P.y));           // engine horn
  } else if (uHullB.w > 5.5) {
    hAO = mix(0.55, 1.0, smoothstep(-0.5, 0.15, P.y));                                                       // deck clutter
  } else if (uHullB.x > 0.5 && uHullB.x < 1.5) {
    hAO = mix(0.60, 1.0, smoothstep(26.0, 33.5, length(P.xz)));                                              // deck under the cluster
  }
  if (uHullC.x > 0.0) {
    float d1 = uHullC.x - P.y, d2 = uHullC.y - P.y;
    float dr = max(smoothstep(5.0, 0.2, d1)*step(0.0, d1), smoothstep(5.0, 0.2, d2)*step(0.0, d2));
    dr *= smoothstep(0.30, 0.72, fbm2(vec2(flow.x*2.6, 7.0 + seed)));
    alb = mix(alb, alb*vec3(0.60, 0.52, 0.42), dr*0.5);
  }
  alb *= mix(0.84, 1.0, hAO);
  diffuseColor.rgb = alb;
}`;

// the hull is painted sheet metal worn thin: a satin metallic sheen and a sharper sun glint, with the grime, drips and rust
// (where hRough is pushed up) staying matte and non-metallic. ?hullmetal= / ?hullrough= to tune.
const HQ = new URLSearchParams(location.search), HULL_METAL = Number(HQ.get('hullmetal') ?? 0.55), HULL_ROUGH = Number(HQ.get('hullrough') ?? 0.6), HULL_SPEC = Number(HQ.get('hullspec') ?? 3.2).toFixed(3), HULL_ENV = Number(HQ.get('hullenv') ?? 1.9);
export function hull(o = {}) {
  const m = new THREE.MeshStandardMaterial({ color: o.color ?? 0xe4dcc4, roughness: (o.rough ?? 0.58) * HULL_ROUGH, metalness: Math.max(o.metal ?? 0.0, HULL_METAL), envMapIntensity: HULL_ENV });
  const uA = { value: new THREE.Vector4(o.pw ?? 3.2, o.ph ?? 4.4, o.rr ?? 10, o.seed ?? 1) };
  const uB = { value: new THREE.Vector4(o.mode ?? 0, o.streak ?? 0.7, o.rust ?? 0.6, o.feature ?? 0) };
  const uC = { value: new THREE.Vector4(o.drip1 ?? 0, o.drip2 ?? 0, 0, 0) };
  return patch(m, (s) => {
    s.vertexShader = rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vOP; varying vec3 vONr;');
    s.vertexShader = rep(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vONr = normal;');
    let f = s.fragmentShader;
    f = rep(f, '#include <common>', '#include <common>\n' + HULL_PARS);
    f = rep(f, '#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= hAO; reflectedLight.indirectSpecular *= hAO;\n' +
      // soft-knee the sun glint: a broad satin sheen keeps its shape, but no highlight can blow out into a white stripe
      // (that fed the bloom, the anamorphic streaks and a scatter of lens ghosts)
      '{ float hs = max(reflectedLight.directSpecular.r, max(reflectedLight.directSpecular.g, reflectedLight.directSpecular.b)); reflectedLight.directSpecular *= 1.0/(1.0 + hs/' + HULL_SPEC + ');\n' +
      '  float hNV = smoothstep(0.04, 0.30, abs(dot(geometryNormal, geometryViewDir))); reflectedLight.directSpecular *= mix(0.30, 1.0, hNV); reflectedLight.indirectSpecular *= mix(0.45, 1.0, hNV); }');
    f = rep(f, '#include <map_fragment>', '#include <map_fragment>\n' + HULL_MAIN);
    f = rep(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(roughness * hRough, 0.05, 1.0);');
    f = rep(f, '#include <metalnessmap_fragment>', 'float metalnessFactor = clamp((metalness + hMetal) * smoothstep(1.45, 0.95, hRough), 0.0, 1.0);');
    f = rep(f, '#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = hullPerturb(-vViewPosition, normal, vec2(dFdx(hH), dFdy(hH)), faceDirection);');
    f = rep(f, '#include <emissivemap_fragment>', 'totalEmissiveRadiance += hEmis;');
    s.fragmentShader = f;
  }, { uHullA: uA, uHullB: uB, uHullC: uC });
}

// ---- rosette / dish face: concentric rings, spokes, glowing amber glass ----------
const ROSETTE = /* glsl */`
float rs_ring(float r, float r0, float w, float px){ return smoothstep(w + px, w, abs(r - r0)); }
`;
function rosette(glow = 1, seed = 0) {
  const m = new THREE.MeshStandardMaterial({ color: 0xb87a45, roughness: 0.58, metalness: 0.9 });   // satin copper: a mirror-like face flared to a white disc when it caught the sun
  const u = { uRos: { value: new THREE.Vector3(glow, seed, 0) } };
  return patch(m, (s) => {
    s.vertexShader = rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec2 vRP;');
    s.vertexShader = rep(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvRP = uv*2.0 - 1.0;');
    let f = s.fragmentShader;
    f = rep(f, '#include <common>', '#include <common>\nvarying vec2 vRP; uniform vec3 uRos; uniform float uTime;\n' + ROSETTE);
    f = rep(f, '#include <map_fragment>', /* glsl */`#include <map_fragment>
      float rr_ = length(vRP), ra = atan(vRP.y, vRP.x), rpx = fwidth(rr_) + 1e-4;
      float metalM = max(max(rs_ring(rr_, 0.955, 0.045, rpx), rs_ring(rr_, 0.70, 0.028, rpx)), max(rs_ring(rr_, 0.44, 0.026, rpx), rs_ring(rr_, 0.19, 0.03, rpx)));
      float sp = 0.0, rot = uTime*0.035 + uRos.y;
      if (rr_ > 0.70) sp = smoothstep(0.10 + rpx*3.0, 0.10, abs(fract((ra + rot*0.3)/6.2832*36.0) - 0.5));
      else if (rr_ > 0.44) { float a2 = fract((ra - rot)/6.2832*12.0) - 0.5; sp = max(smoothstep(0.07 + rpx*2.0, 0.07, abs(a2)), rs_ring(rr_, 0.57 + 0.09*cos(a2*6.2832), 0.014, rpx)); }
      else if (rr_ > 0.19) sp = smoothstep(0.09 + rpx*2.0, 0.09, abs(fract((ra + rot*1.7)/6.2832*8.0) - 0.5));
      else sp = rs_ring(rr_, 0.09, 0.02, rpx);
      metalM = max(metalM, sp);
      float glassM = 1.0 - metalM;
      vec3 glw = mix(vec3(1.0, 0.60, 0.22)*7.0, vec3(1.0, 0.36, 0.09)*2.2, smoothstep(0.0, 0.5, rr_));
      glw = mix(glw, vec3(0.85, 0.22, 0.05)*1.1, smoothstep(0.5, 0.95, rr_));
      float fl = 0.86 + 0.14*sin(uTime*1.3 + uRos.y*9.0 + rr_*5.0);
      diffuseColor.rgb = mix(vec3(0.10, 0.04, 0.015), diffuseColor.rgb, metalM);
      float rosGlass = glassM;`);
    f = rep(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.34, rosGlass);');
    f = rep(f, '#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * (1.0 - rosGlass);');
    f = rep(f, '#include <emissivemap_fragment>', 'totalEmissiveRadiance += glw * rosGlass * fl * uRos.x;');
    s.fragmentShader = f;
  }, u);
}

// ---------------------------------------------------------------------------------
const lathe = (pts, seg = 96) => new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(p[0], 0.0001), p[1])), seg);

function boosterProfile(R, H) {
  const p = [[R * 0.99, 0], [R * 1.03, 0.2], [R * 1.03, 1.1], [R * 0.93, 1.35]];
  const y0 = 1.35, yb = H * 0.42;
  for (let i = 1; i <= 10; i++) { const t = i / 10; p.push([R * (0.92 + 0.08 * Math.sin(t * Math.PI / 2)), y0 + (yb - y0) * t]); }
  const sEnd = 0.87;
  for (let i = 1; i <= 26; i++) { const s = sEnd * i / 26; p.push([R * Math.pow(1 - Math.pow(s, 2.3), 0.62), yb + (H - yb) * s]); }
  return p;
}
// swept horn: path lies in the local x(radial)-y plane, cross-section radius varies
function horn(pathFn, radFn, n = 48, m = 28, inner = false) {
  const pos = [], idx = [], uv = [];
  const P = [], T = [];
  for (let i = 0; i <= n; i++) P.push(pathFn(i / n));
  for (let i = 0; i <= n; i++) { const a = P[Math.max(0, i - 1)], b = P[Math.min(n, i + 1)]; T.push(new THREE.Vector2(b.x - a.x, b.y - a.y).normalize()); }
  for (let i = 0; i <= n; i++) {
    const nx = -T[i].y, ny = T[i].x, r = radFn(i / n);
    for (let j = 0; j <= m; j++) {
      const a = j / m * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      pos.push(P[i].x + nx * c * r, P[i].y + ny * c * r, s * r); uv.push(j / m, i / n);
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const a = i * (m + 1) + j, b = a + m + 1;
    if (inner) idx.push(a, b, a + 1, b, b + 1, a + 1); else idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const bez = (p0, p1, p2, p3) => (t) => { const u = 1 - t; return new THREE.Vector2(u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0], u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]); };

export function buildTower() {
  const g = new THREE.Group();
  const rng = mulberry(7);
  const add = (geo, mat, opt = {}) => { const m = new THREE.Mesh(geo, mat); m.castShadow = opt.cast ?? true; m.receiveShadow = true; (opt.parent || g).add(m); return m; };
  const DEG = Math.PI / 180;
  const polar = (obj, r, phi, y) => { obj.position.set(Math.sin(phi) * r, y, Math.cos(phi) * r); obj.rotation.y = phi; return obj; };

  const mTrunk = hull({ pw: 3.6, ph: 4.3, rr: 11.5, seed: 1, feature: 1, streak: 0.75, rust: 0.55 });
  const mBell = hull({ pw: 3.0, ph: 3.6, rr: 16, seed: 2, streak: 0.9, rust: 0.7, feature: 4 });
  const mBox = hull({ pw: 2.2, ph: 2.6, seed: 9, mode: 2, streak: 0.6, rust: 0.7, feature: 6 });
  const mDeck = hull({ pw: 3.4, ph: 3.0, rr: 30, seed: 3, mode: 1, streak: 0.55, rust: 0.6, rough: 0.66 });
  const mSaucer = hull({ pw: 4.2, ph: 2.4, rr: 38, seed: 4, feature: 2, streak: 0.9, rust: 0.8, rough: 0.6 });
  const mFlat = hull({ pw: 2.2, ph: 2.6, seed: 5, mode: 2, streak: 0.6, rust: 0.6 });
  const mTrim = hull({ pw: 60, ph: 60, rr: 12, seed: 6, streak: 0.5, rust: 0.4, color: 0xd9cfb3 });
  const mDark = patch(new THREE.MeshStandardMaterial({ color: 0x0c0b0a, roughness: 0.7, metalness: 0.3 }));
  const mGold = patch(new THREE.MeshStandardMaterial({ color: 0xd9b46a, roughness: 0.27, metalness: 1.0 }));
  const mGlass = patch(new THREE.MeshStandardMaterial({ color: 0x0a0d10, roughness: 0.07, metalness: 0.0 }));
  const mSteel = patch(new THREE.MeshStandardMaterial({ color: 0x8a8578, roughness: 0.6, metalness: 0.8 }));
  const mCopper = patch(new THREE.MeshStandardMaterial({ color: 0xb8683a, roughness: 0.42, metalness: 0.9 }));
  const mDish = hull({ pw: 60, ph: 60, rr: 3, seed: 8, streak: 0.5, rust: 0.4, color: 0xd9cfb3 }); mDish.side = THREE.DoubleSide;

  // --- saucer (underside + deck in one counter-clockwise profile) ---------------------
  add(lathe([[0, -13.5], [13.5, -13.5], [14.2, -13.2], [17.5, -9.8], [25.5, -7.6], [32.6, -5.75], [33.0, -5.45], [35.4, -5.1], [35.6, -2.75],
    [35.9, -2.45], [38.6, -2.2], [40.3, -1.95], [40.95, -1.55], [41.2, -0.95], [40.95, -0.35], [40.4, -0.02]], 160), mSaucer);
  add(lathe([[40.4, -0.02], [40.1, 0.12], [38.5, 0.34], [30.0, 1.15], [27.0, 1.5], [0, 1.5]], 160), mDeck);

  // --- trunk + flared bell + ring bands ---------------------------------------------
  add(lathe([[11.5, 0.5], [11.5, 262], [10.6, 263], [0, 263]], 112), mTrunk);
  const bell = [];
  for (let i = 0; i <= 30; i++) { const y = 1.2 + (40.5 - 1.2) * i / 30; bell.push([11.72 + 15.6 * Math.pow(1 - i / 30, 2.5), y]); }
  bell.push([11.72, 41.0], [11.5, 41.3]);
  add(lathe(bell, 128), mBell);
  for (let y = 41.3; y < 262; y += 11.5) add(lathe([[11.5, y - 0.6], [12.05, y - 0.42], [12.12, y - 0.3], [12.12, y + 0.3], [12.05, y + 0.42], [11.5, y + 0.6]], 96), mTrim);
  // --- nose: the trunk ends like a rocket - collar, ogive cone with a copper band and portholes, gold tip and a mast ---
  {
    const y0 = 262, R0 = 11.5, NH = 44;
    const mNose = hull({ pw: 3.2, ph: 3.8, rr: 8, seed: 12, streak: 0.85, rust: 0.6 });
    add(lathe([[R0, y0 - 0.2], [R0 + 0.55, y0 + 0.1], [R0 + 0.62, y0 + 0.5], [R0 + 0.62, y0 + 1.5], [R0 + 0.3, y0 + 1.9], [R0 + 0.3, y0 + 2.5], [R0 + 0.05, y0 + 2.8]], 112), mTrim);
    const ogive = (t) => R0 * Math.pow(Math.max(0, 1 - Math.pow(t, 2.1)), 0.58);
    const prof = []; const yb = y0 + 2.8, tEnd = 0.93;
    for (let i = 0; i <= 40; i++) { const t = tEnd * i / 40; prof.push([Math.max(0.01, ogive(t)), yb + NH * t]); }
    add(lathe(prof, 112), mNose);
    // copper band and a steel band
    for (const [t, m] of [[0.34, mCopper], [0.6, mSteel]]) { const r = ogive(t), y = yb + NH * t; add(lathe([[r - 0.03, y - 0.35], [r + 0.16, y - 0.25], [r + 0.16, y + 0.25], [r - 0.03, y + 0.35]], 96), m); }
    // gold tip
    const tr = ogive(tEnd), ty = yb + NH * tEnd, tip = [];
    for (let i = 0; i <= 14; i++) { const a = i / 14 * Math.PI / 2; tip.push([Math.max(0.01, tr * Math.cos(a)), ty + 2.6 * Math.sin(a)]); }
    add(lathe(tip, 48), mGold);
    // mast with two cross-bars and a beacon ball (steady, not blinking)
    const mast = add(new THREE.CylinderGeometry(0.12, 0.28, 16, 10), mSteel); mast.position.y = ty + 2.4 + 8;
    for (const [h, w] of [[5, 3.2], [9.5, 2.0]]) { const bar = add(new THREE.BoxGeometry(w, 0.12, 0.12), mSteel, { cast: false }); bar.position.y = ty + 2.4 + h; }
    const ball = add(new THREE.SphereGeometry(0.42, 16, 12), mGold, { cast: false }); ball.position.y = ty + 2.4 + 16.3;
    // a ring of small round portholes low on the cone
    const tp = 0.16, rp = ogive(tp), yp = yb + NH * tp;
    for (let i = 0; i < 12; i++) {
      const phi = (i / 12) * Math.PI * 2;
      const w = add(new THREE.CircleGeometry(0.62, 24), mGlass, { cast: false }); polar(w, rp + 0.04, phi, yp); w.rotation.set(-0.24, phi, 0, 'YXZ');
      const r = add(new THREE.TorusGeometry(0.62, 0.09, 8, 24), mTrim, { cast: false }); r.position.copy(w.position); r.rotation.copy(w.rotation);
    }
  }
  // (pilasters removed: straight bars on the tapering ogive stood off the wall and read as thin light stripes)

  // --- boosters --------------------------------------------------------------------------
  const boosters = [{ phi: -19, r: 22.5, R: 5.0, H: 52 }, { phi: -93, r: 28.5, R: 5.3, H: 47 }, { phi: 61, r: 26.5, R: 4.9, H: 46 }, { phi: 150, r: 26, R: 5.0, H: 48 }, { phi: -168, r: 26, R: 5.0, H: 48 }];
  boosters.forEach((b, bi) => {
    const bg = new THREE.Group(); polar(bg, b.r, b.phi * DEG, 1.35); g.add(bg);
    const prof = boosterProfile(b.R, b.H);
    const mB = hull({ pw: 2.6, ph: 3.9, rr: b.R, seed: 10 + bi, feature: 3, streak: 0.85, rust: 0.65, drip1: b.H * 0.42 - 0.2, drip2: b.H * 0.62 - 0.2 });
    add(lathe(prof, 72), mB, { parent: bg });
    const tip = prof[prof.length - 1];
    // collar + polished nose cap
    add(lathe([[tip[0], tip[1] - 0.05], [tip[0] + 0.22, tip[1] + 0.05], [tip[0] + 0.22, tip[1] + 0.25], [tip[0] + 0.05, tip[1] + 0.36], [tip[0] + 0.2, tip[1] + 0.48], [tip[0] + 0.2, tip[1] + 0.68], [tip[0] - 0.05, tip[1] + 0.8]], 48), mSteel, { parent: bg });
    const cap = []; const cr = tip[0] - 0.05, ch = b.H - tip[1] - 0.8;
    for (let i = 0; i <= 14; i++) { const a = i / 14 * Math.PI / 2; cap.push([cr * Math.cos(a), tip[1] + 0.8 + ch * Math.sin(a)]); }
    add(lathe(cap, 48), mGold, { parent: bg });
    // ring bands
    for (const fy of [0.42, 0.62]) { const y = b.H * fy, rr = fy < 0.5 ? b.R : b.R * Math.pow(1 - Math.pow((fy - 0.42) / 0.58, 2.3), 0.62); add(lathe([[rr - 0.02, y - 0.28], [rr + 0.13, y - 0.2], [rr + 0.13, y + 0.2], [rr - 0.02, y + 0.28]], 64), fy < 0.5 ? mTrim : mCopper, { parent: bg }); }
    // round intake facing outward
    const port = new THREE.Group(); port.position.set(0, b.H * 0.25, b.R - 0.2); bg.add(port);
    add(new THREE.TorusGeometry(1.45, 0.24, 14, 48), mTrim, { parent: port });
    add(new THREE.CircleGeometry(1.45, 40), mDark, { parent: port }).position.z = -0.05;
    add(new THREE.TorusGeometry(0.75, 0.1, 10, 32), mSteel, { parent: port }).position.z = -0.02;
    // oval viewport + two small glowing rosettes high on the body
    const s55 = (0.55 - 0.42) / 0.58, r55 = b.R * Math.pow(1 - Math.pow(s55, 2.3), 0.62);
    const eye = add(new THREE.SphereGeometry(1, 32, 20), mGlass, { parent: bg }); eye.scale.set(0.95, 1.7, 0.32); eye.position.set(0.2, b.H * 0.55, r55 - 0.12);
    const eyeR = add(new THREE.TorusGeometry(1, 0.1, 10, 48), mTrim, { parent: bg }); eyeR.scale.set(1.0, 1.78, 1.6); eyeR.position.copy(eye.position).z += 0.08;
    for (const [dx, fy, rad] of [[0.9, 0.735, 0.62], [-0.75, 0.70, 0.42]]) {
      const s = (fy - 0.42) / 0.58, rr = b.R * Math.pow(1 - Math.pow(s, 2.3), 0.62), a = Math.asin(dx / rr);
      const ro = add(new THREE.CircleGeometry(rad, 32), rosette(0.8, bi + dx), { parent: bg, cast: false });
      ro.position.set(Math.sin(a) * (rr + 0.05), b.H * fy, Math.cos(a) * (rr + 0.05)); ro.rotation.set(-0.33, a, 0, 'YXZ');
      const rt2 = add(new THREE.TorusGeometry(rad, 0.07, 8, 32), mGold, { parent: bg }); rt2.position.copy(ro.position); rt2.rotation.copy(ro.rotation);
    }
    // conduits
    for (const a of [2.2, -2.3]) { const c = add(new THREE.CylinderGeometry(0.16, 0.16, b.H * 0.36, 10), mSteel, { parent: bg }); c.position.set(Math.sin(a) * (b.R + 0.1), b.H * 0.21, Math.cos(a) * (b.R + 0.1)); }
    // flying struts to the trunk
    for (const k of [-1, 1]) {
      const p0 = new THREE.Vector3(k * 1.6, b.H * 0.50, -b.R * 0.86), p2 = new THREE.Vector3(k * 2.4, b.H * 0.50 + 9.5, -(b.r - 11.3));
      const p1 = new THREE.Vector3(k * 2.2, b.H * 0.50 + 9.0, -b.R * 1.2);
      add(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p0, p1, p2), 24, 0.5, 10), mTrim, { parent: bg });
    }
  });

  // --- swooping engine horns between the boosters --------------------------------------
  const mHorn = hull({ pw: 2.4, ph: 3.0, seed: 21, mode: 2, streak: 0.8, rust: 0.75, feature: 5 });
  for (const phi of [-55, 21, 106, -131]) {
    const hg = new THREE.Group(); hg.rotation.y = phi * DEG - Math.PI / 2; g.add(hg);   // local +x -> radial
    const path = bez([11.2, 44], [12.2, 19], [17.5, 4.9], [32.2, 4.1]);
    const rad = (t) => 1.9 + 1.55 * t * t * (3 - 2 * t) + 0.35 * Math.pow(t, 12);
    add(horn(path, rad, 56, 28), mHorn, { parent: hg });
    add(horn((t) => path(0.80 + 0.2 * t), (t) => rad(0.80 + 0.2 * t) - 0.26, 10, 28, true), mDark, { parent: hg, cast: false });
    const lip = add(new THREE.TorusGeometry(rad(1) - 0.1, 0.24, 12, 48), mTrim, { parent: hg }); lip.position.set(32.2, 4.1, 0); lip.rotation.y = Math.PI / 2;
    const plug = add(new THREE.CircleGeometry(rad(0.82) - 0.2, 32), mDark, { parent: hg, cast: false }); plug.position.set(path(0.82).x, path(0.82).y, 0); plug.rotation.y = Math.PI / 2;
    const cone = add(new THREE.ConeGeometry(0.9, 2.4, 20), mSteel, { parent: hg, cast: false }); cone.position.set(30.2, 4.1, 0); cone.rotation.z = -Math.PI / 2;
    // saddle fairing where the horn meets the deck
    const fair = add(new THREE.SphereGeometry(1, 24, 12), mFlat, { parent: hg }); fair.scale.set(5.4, 1.5, 3.3); fair.position.set(27.2, 1.6, 0);
  }

  // --- rosette windows on the trunk -----------------------------------------------------
  for (const [phi, y, R, glow] of [[2, 63.2, 5.3, 1.0], [70, 61.5, 4.6, 0.9], [31, 44.5, 1.9, 0.9], [-62, 58, 3.4, 0.9]]) {
    const rg = new THREE.Group(); polar(rg, 11.5, phi * DEG, y); g.add(rg);
    const house = add(new THREE.CylinderGeometry(R * 1.04, R * 1.04, 2.6, 56, 1, true), mTrim, { parent: rg }); house.rotation.x = Math.PI / 2; house.position.z = -0.1;
    const face = add(new THREE.CircleGeometry(R, 72), rosette(glow, phi), { parent: rg, cast: false }); face.position.z = 1.05;
    const rim = add(new THREE.TorusGeometry(R * 1.02, R * 0.055, 12, 72), mGold, { parent: rg }); rim.position.z = 1.15;
  }

  // --- dishes, deck clutter, railing ------------------------------------------------------
  const dishProf = []; for (let i = 0; i <= 12; i++) { const t = i / 12; dishProf.push([t, 0.32 * t * t]); }
  for (const [phi, r, y, R, tilt, yaw] of [[-64, 34.5, 7.5, 2.7, 0.9, -0.5], [-55, 36.8, 12.0, 2.2, 0.75, 0.2], [-72, 37.5, 4.6, 1.8, 1.05, -0.9], [-47, 33.5, 5.2, 1.5, 0.8, 0.5]]) {
    const dg = new THREE.Group(); polar(dg, r, phi * DEG, 1.3); g.add(dg);
    const mast = add(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.8, y * 0.8, -0.6), new THREE.Vector3(0, y, 0)), 16, 0.16, 8), mTrim, { parent: dg });
    const head = new THREE.Group(); head.position.y = y; head.rotation.set(tilt - Math.PI / 2, yaw, 0, 'YXZ'); dg.add(head);
    const bowl = add(new THREE.LatheGeometry(dishProf.map((p) => new THREE.Vector2(Math.max(p[0] * R, 1e-4), p[1] * R)), 48), mDish, { parent: head });
    const facePl = add(new THREE.CircleGeometry(R * 0.985, 48), rosette(0.0, phi), { parent: head, cast: false }); facePl.rotation.x = -Math.PI / 2; facePl.position.y = 0.33 * R;
    const feed = add(new THREE.CylinderGeometry(0.05, 0.05, R * 0.75, 6), mSteel, { parent: head }); feed.position.y = R * 0.55;
    add(new THREE.SphereGeometry(0.16, 10, 8), mGold, { parent: head }).position.y = R * 0.93;
  }
  {
    const n = 110, box = new THREE.BoxGeometry(1, 1, 1), im = new THREE.InstancedMesh(box, mBox, n), d = new THREE.Object3D();
    for (let i = 0; i < n; i++) {
      const r = 28.5 + rng() * 10.5, phi = rng() * Math.PI * 2, sx = 0.5 + rng() * 2.6, sy = 0.35 + rng() * rng() * 2.4, sz = 0.5 + rng() * 2.2;
      d.position.set(Math.sin(phi) * r, 1.15 + (40 - r) * 0.06 + sy / 2 - 0.1, Math.cos(phi) * r); d.rotation.y = phi + (rng() < 0.3 ? rng() : 0); d.scale.set(sx, sy, sz); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
    }
    im.castShadow = im.receiveShadow = true; g.add(im);
    const np = 132, post = new THREE.CylinderGeometry(0.035, 0.035, 1.15, 5), ip = new THREE.InstancedMesh(post, mSteel, np);
    for (let i = 0; i < np; i++) { const phi = i / np * Math.PI * 2; d.position.set(Math.sin(phi) * 39.9, 0.7, Math.cos(phi) * 39.9); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.updateMatrix(); ip.setMatrixAt(i, d.matrix); }
    g.add(ip);
    for (const y of [1.25, 0.75]) { const rail = add(new THREE.TorusGeometry(39.9, 0.03, 5, 200), mSteel, { cast: false }); rail.rotation.x = Math.PI / 2; rail.position.y = y; }
    // antenna masts
    for (const [phi, r, h] of [[-30, 37, 9], [40, 36, 13], [75, 38, 7], [-100, 38.5, 11]]) { const a = add(new THREE.CylinderGeometry(0.03, 0.09, h, 6), mSteel); polar(a, r, phi * DEG, 1.2 + h / 2); }
  }
  // --- observation gallery where the bell meets the trunk -------------------------------------
  add(lathe([[11.5, 41.55], [14.3, 41.55], [14.45, 41.68], [14.45, 41.86], [14.3, 41.98], [11.5, 41.98]], 96), mTrim);
  {
    const d = new THREE.Object3D(), np = 48, ip = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 1.1, 5), mSteel, np);
    for (let i = 0; i < np; i++) { const phi = i / np * Math.PI * 2; d.position.set(Math.sin(phi) * 14.3, 42.5, Math.cos(phi) * 14.3); d.updateMatrix(); ip.setMatrixAt(i, d.matrix); }
    g.add(ip);
    for (const y of [43.05, 42.55]) { const rail = add(new THREE.TorusGeometry(14.3, 0.028, 5, 120), mSteel, { cast: false }); rail.rotation.x = Math.PI / 2; rail.position.y = y; }
  }
  // --- sagging cables from the boosters up to the trunk ---------------------------------------------
  {
    const mCable = patch(new THREE.MeshStandardMaterial({ color: 0x1b1a18, roughness: 0.6, metalness: 0.4 }));
    for (const b of boosters.slice(0, 3)) for (const k of [-1, 1]) {
      const a = b.phi * DEG, ca = Math.cos(a), sa = Math.sin(a);
      const loc = (x, y, z) => new THREE.Vector3(sa * (b.r + z) + ca * x, 1.35 + y, ca * (b.r + z) - sa * x);
      const p0 = loc(k * 0.9, b.H * 0.86, -1.6), p2 = loc(k * 3.4, b.H * 0.86 + 17, -(b.r - 11.7));
      const p1 = p0.clone().lerp(p2, 0.5); p1.y -= 5.5;
      add(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p0, p1, p2), 28, 0.05, 5), mCable, { cast: false });
    }
  }
  // --- a few people at the deck rail: the strongest scale cue in the frame ----------------------------
  {
    const mCloth = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }));
    const mSkin = patch(new THREE.MeshStandardMaterial({ color: 0xb98a6a, roughness: 0.7 }));
    const who = [[-39, 38.6, 0.2], [-37.6, 38.9, 2.6], [-15, 39.0, 0.4], [5, 38.7, -0.5], [6.6, 39.1, 1.2], [8.3, 38.4, 3.0], [31, 38.9, 0.3], [-58, 38.8, 0.9]];
    const tones = [[0.10, 0.12, 0.16], [0.42, 0.30, 0.14], [0.55, 0.52, 0.46], [0.36, 0.12, 0.06], [0.14, 0.16, 0.12], [0.20, 0.20, 0.24], [0.48, 0.40, 0.30], [0.09, 0.09, 0.10]];
    const torso = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.19, 0.46, 3, 10), mCloth, who.length), legs = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.085, 0.70, 2, 8), mCloth, who.length * 2);
    const head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.115, 10, 8), mSkin, who.length), d = new THREE.Object3D(), c = new THREE.Color();
    who.forEach(([phi, r, face], i) => {
      const a = phi * DEG, px = Math.sin(a) * r, pz = Math.cos(a) * r, y0 = 0.30, rot = a + face, h = 0.94 + (i * 0.37 % 0.12);
      d.scale.set(h, h, h); d.rotation.set(0, rot, 0);
      d.position.set(px, y0 + 1.13 * h, pz); d.updateMatrix(); torso.setMatrixAt(i, d.matrix); torso.setColorAt(i, c.setRGB(...tones[i % tones.length]));
      d.position.set(px, y0 + 1.63 * h, pz); d.updateMatrix(); head.setMatrixAt(i, d.matrix);
      for (const k of [-1, 1]) { d.position.set(px + Math.cos(rot) * 0.1 * k * h, y0 + 0.44 * h, pz - Math.sin(rot) * 0.1 * k * h); d.updateMatrix(); const li = i * 2 + (k > 0 ? 1 : 0); legs.setMatrixAt(li, d.matrix); legs.setColorAt(li, c.setRGB(0.07, 0.07, 0.09)); }
    });
    for (const m of [torso, legs, head]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
  }
  return g;
}

// small globe-on-a-stem structure standing on the outcrop
export function buildGlobe() {
  const g = new THREE.Group();
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; g.add(m); return m; };
  const mStem = hull({ pw: 1.4, ph: 2.2, rr: 0.9, seed: 31, streak: 1.0, rust: 0.8 });
  const mRib = hull({ pw: 40, ph: 40, rr: 2.6, seed: 32, streak: 0.8, rust: 0.5, color: 0xcdb98a });
  add(lathe([[1.35, 0], [1.3, 0.25], [0.92, 0.6], [0.78, 3.0], [0.72, 6.2], [0.9, 6.9]], 40), mStem);
  const ribs = [];
  for (let i = 0; i <= 9; i++) { const t = i / 9, r = 0.95 + 1.85 * Math.sin(t * Math.PI / 2), y = 6.9 + 2.5 * t; ribs.push([r - 0.1, y], [r + 0.06, y + 0.07], [r + 0.06, y + 0.2], [r - 0.1, y + 0.27]); }
  add(lathe(ribs, 56), mRib);
  const dome = patch(new THREE.MeshPhysicalMaterial({ color: 0xe9dcc0, roughness: 0.34, metalness: 0.0, clearcoat: 1.0, clearcoatRoughness: 0.12 }), (s) => {
    s.vertexShader = rep(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vOP;');
    s.vertexShader = rep(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvOP = position;');
    s.fragmentShader = rep(s.fragmentShader, '#include <common>', '#include <common>\nvarying vec3 vOP;\n' + NOISE);
    s.fragmentShader = rep(s.fragmentShader, '#include <map_fragment>', /* glsl */`#include <map_fragment>
      { float lat = vOP.y/2.85 + 0.07*fbm3(vOP*1.3);
        float band = smoothstep(0.02, 0.10, lat)*smoothstep(0.36, 0.26, lat);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.42, 0.16), band*0.8);
        diffuseColor.rgb *= 0.9 + 0.2*fbm3(vOP*vec3(0.6, 5.0, 0.6) + 3.0); }`);
  });
  const sp = add(new THREE.SphereGeometry(2.85, 48, 32), dome); sp.position.y = 11.45;
  return g;
}
