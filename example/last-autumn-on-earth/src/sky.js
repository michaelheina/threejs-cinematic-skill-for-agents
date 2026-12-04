import * as THREE from 'three';
import { FSPass, rt, U } from './core.js';
import { ATMO, NOISE } from './glsl.js';

// ---------------------------------------------------------------------------------
// GPU-generated tileable noise volumes (Perlin-Worley base, Worley detail) + weather map
// ---------------------------------------------------------------------------------
const NOISE_GEN = /* glsl */`
uniform float uZ; uniform int uMode;
uvec3 pcg(uvec3 v){
  v = v*1664525u + 1013904223u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y;
  v ^= v >> 16u; v.x += v.y*v.z; v.y += v.z*v.x; v.z += v.x*v.y; return v;
}
vec3 h3(vec3 c, float per, float seed){
  vec3 m = mod(c, per);
  uvec3 u = pcg(uvec3(ivec3(m)) + uvec3(uint(seed)));
  return vec3(u) * (1.0/4294967295.0);
}
float worley(vec3 p, float f, float seed){
  p *= f; vec3 id = floor(p), fr = fract(p); float md = 1e3;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
    vec3 ofs = vec3(float(x), float(y), float(z));
    vec3 d = ofs + h3(id + ofs, f, seed) - fr;
    md = min(md, dot(d, d));
  }
  return 1.0 - clamp(sqrt(md), 0.0, 1.0);
}
float grad(vec3 i, vec3 w, vec3 ofs, float f, float seed){
  return dot(normalize(h3(i + ofs, f, seed)*2.0 - 1.0), w - ofs);
}
float perlin(vec3 p, float f, float seed){
  p *= f; vec3 i = floor(p), w = fract(p);
  vec3 u = w*w*w*(w*(w*6.0 - 15.0) + 10.0);
  float a = grad(i,w,vec3(0,0,0),f,seed), b = grad(i,w,vec3(1,0,0),f,seed);
  float c = grad(i,w,vec3(0,1,0),f,seed), d = grad(i,w,vec3(1,1,0),f,seed);
  float e = grad(i,w,vec3(0,0,1),f,seed), g = grad(i,w,vec3(1,0,1),f,seed);
  float h = grad(i,w,vec3(0,1,1),f,seed), k = grad(i,w,vec3(1,1,1),f,seed);
  return mix(mix(mix(a,b,u.x), mix(c,d,u.x), u.y), mix(mix(e,g,u.x), mix(h,k,u.x), u.y), u.z);
}
float pfbm(vec3 p, float f, int oct, float seed){
  float a = 1.0, s = 0.0, n = 0.0;
  for(int i=0;i<oct;i++){ s += a*perlin(p, f, seed + float(i)*13.0); n += a; f *= 2.0; a *= 0.5; }
  return s/n;
}
float wfbm(vec3 p, float f, float seed){
  return worley(p, f, seed)*0.625 + worley(p, f*2.0, seed+3.0)*0.25 + worley(p, f*4.0, seed+7.0)*0.125;
}
void main(){
  vec3 p = vec3(vUv, uZ);
  if (uMode == 0) {
    float pn = clamp(pfbm(p, 4.0, 5, 1.0)*1.25 + 0.5, 0.0, 1.0);
    float w1 = wfbm(p, 4.0, 11.0), w2 = wfbm(p, 8.0, 23.0), w3 = wfbm(p, 16.0, 37.0);
    o = vec4(mix(w1, 1.0, pn), w1, w2, w3);
  } else if (uMode == 1) {
    o = vec4(wfbm(p, 2.0, 51.0), wfbm(p, 4.0, 63.0), wfbm(p, 8.0, 77.0), 1.0);
  } else {
    vec3 q = vec3(vUv, 0.37);
    float c = clamp(pfbm(q, 3.0, 4, 91.0)*1.5 + 0.5, 0.0, 1.0);
    float w = worley(vec3(vUv, 0.5), 6.0, 97.0);
    float cov = smoothstep(0.22, 0.80, mix(c, w, 0.32));
    float typ = clamp(pfbm(q + 0.31, 2.0, 3, 131.0)*1.6 + 0.5, 0.0, 1.0);
    o = vec4(cov, typ, 0.0, 1.0);
  }
}`;

function makeNoise(renderer) {
  const pass = new FSPass(NOISE_GEN, { uZ: { value: 0 }, uMode: { value: 0 } });
  const mk3 = (n, mode) => {
    const t = new THREE.WebGL3DRenderTarget(n, n, n, {
      format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: false,
    });
    t.texture.wrapR = THREE.RepeatWrapping;
    pass.u.uMode.value = mode;
    for (let z = 0; z < n; z++) { pass.u.uZ.value = (z + 0.5) / n; pass.render(renderer, t, z); }
    return t;
  };
  const base = mk3(128, 0), detail = mk3(32, 1);
  const weather = new THREE.WebGLRenderTarget(512, 512, {
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false, generateMipmaps: false,
  });
  pass.u.uMode.value = 2; pass.render(renderer, weather);
  renderer.setRenderTarget(null);
  pass.mat.dispose();
  return { base, detail, weather };
}

// ---------------------------------------------------------------------------------
// Volumetric cumulus: raymarched into an oversized "sky buffer", amortised over frames
// ---------------------------------------------------------------------------------
const CLOUD_FRAG = /* glsl */`
${ATMO}
uniform sampler3D tBase; uniform sampler3D tDetail;
uniform vec4 uView;   // sky window: centre azimuth, half width, centre elevation, half height (radians)
uniform vec3 uCam;
uniform vec4 uLook;   // x sigma, y erode, z sun gain, w ambient gain
uniform vec4 uStorm;  // x light on all clouds, y light on far clouds (storm front over the range), z blue-grey storm tint, w keep the clouds near the sun lit
uniform vec4 uLook2;  // x light sigma, y density gain, z min top, w coverage falloff with height
uniform float uJit; uniform vec4 uCirrus;
uniform float uAltoL;  // sun gain of the second deck
uniform vec4 uAlto;   // v3.12: second deck above the cumulus tops - x coverage offset, y base altitude (m), z thickness (m), w density
const float PR = 6360000.0;
uniform vec2 uShape;   // v3.9: x merge of neighbouring cells into one body, y billow tile (m)
const float DET_TILE = 1150.0;
const float MAXD = 64000.0;

float hitAlt(vec3 ro, vec3 rd, float h){
  float a = dot(rd.xz, rd.xz) * (0.5/PR);
  float dh = h - ro.y;
  return 2.0*dh / (rd.y + sqrt(max(rd.y*rd.y + 4.0*a*dh, 0.0)) + 1e-9);
}
float cloudD(vec3 p, int lod, out float hh){
  float alt = p.y + dot(p.xz, p.xz) * (0.5/PR);
  float hN = (alt - uCloudQ.x) / (uCloudQ.y - uCloudQ.x);
  hh = hN;
  if (hN <= 0.0 || hN >= 1.0) return 0.0;
  vec2 wq = p.xz + uCloudP.zw * uCloudP.x;
  vec4 w = textureLod(tWeather, wq / uCloudQ.z, 0.0);
  float cov = atmoCoverW(w.r, p.xz);
  // v3.9: a broad, low-frequency mass under the cells: neighbouring cells merge into one cloud body instead of
  // reading as separate cut-out pieces
  float wl = textureLod(tWeather, wq / (uCloudQ.z*2.7) + vec2(0.71, 0.23), 0.0).r;
  cov = clamp(max(cov, smoothstep(0.42, 0.80, wl)*0.55*uShape.x*step(0.02, cov + wl - 0.45)), 0.0, 1.0);
  float w2 = textureLod(tWeather, wq * (1.0/8200.0) + vec2(0.37, 0.11), 0.0).g;
  float top = mix(uLook2.z, 1.0, clamp(w.g*0.55 + w2*0.75 - 0.12, 0.0, 1.0));
  hh = hN / top;
  if (hh >= 1.0 || cov <= 0.02) return 0.0;
  float prof = smoothstep(0.0, 0.09, hh) * smoothstep(1.0, 0.50, hh);
  float covH = cov * mix(1.0, uLook2.w, smoothstep(0.12, 0.95, hh));
  vec3 q = vec3(wq.x, p.y - uCloudP.x*0.6, wq.y);
  vec4 n = textureLod(tBase, q * (1.0/uShape.y), 0.0);
  float wf = n.g*0.625 + n.b*0.25 + n.a*0.125;
  float base = clamp((n.r - (wf - 1.0)) / (2.0 - wf), 0.0, 1.0);
  float d = (base*prof - (1.0 - covH)) / max(covH, 1e-3);
  d *= covH;
  if (d <= 0.0) return 0.0;
  if (lod > 0) return min(d * uLook2.y, 1.0);
  vec3 dq = q + vec3(uCloudP.x*2.0, 0.0, uCloudP.x*1.3);
  vec3 dn = textureLod(tDetail, dq * (1.0/DET_TILE), 0.0).rgb;
  float hf = dn.r*0.55 + dn.g*0.28 + dn.b*0.17;
  float hf2 = textureLod(tDetail, dq * (3.7/DET_TILE), 0.0).g;
  hf = mix(hf, hf2, 0.22);
  float bil = clamp(hh*4.0, 0.0, 1.0);
  float m = mix(hf, 1.0 - hf, bil) * uLook.y + (1.0 - n.b) * 0.22 * bil;
  d = (d - m) / (1.0 - min(m, 0.9));
  return clamp(d * uLook2.y, 0.0, 1.0);
}
float hg(float c, float g){ float g2 = g*g; return (1.0 - g2) / pow(1.0 + g2 - 2.0*g*c, 1.5); }
vec3 cloudLight(vec3 p, float d, float hh, float cosT){
  float od = 0.0, ds = 60.0, acc = 0.0, h2;
  for(int i=0;i<6;i++){
    vec3 q = p + uSunDir * (acc + ds*0.5);
    od += cloudD(q, i < 2 ? 0 : 1, h2) * ds;
    acc += ds; ds *= 1.65;
  }
  float tau = od * uLook2.x;
  // v3.9: octave multiple scattering (Wrenninge) with a Mie-like phase - forward lobe, back lobe and a tight
  // silver-lining lobe round the sun; each octave scatters wider, attenuates less and reaches deeper into the cloud
  float ms = 0.0, oa = 1.0, ob = 1.0, oc = 1.0;
  for (int k = 0; k < 4; k++) {
    float phk = mix(hg(cosT, 0.62*oc), hg(cosT, -0.22*oc), 0.42) + 0.025*hg(cosT, 0.86*oc);
    ms += oa * exp(-tau*ob) * (0.55 + 0.45*phk);
    oa *= 0.52; ob *= 0.38; oc *= 0.55;
  }
  ms /= 2.05;
  float e = (exp(-tau) + 0.5*exp(-tau*0.35) + 0.25*exp(-tau*0.10)) / 1.75;
  float powder = mix(1.0, 1.0 - exp(-d*9.0), 0.55 * (1.0 - e));
  vec3 ambTop = vec3(0.84, 0.88, 0.95), ambBot = vec3(0.30, 0.33, 0.39);   // v3.7: grey-blue bellies, not warm grey
  float hc = clamp(hh, 0.0, 1.0);
  float o1 = cloudD(p + vec3(0.0, 170.0, 0.0), 1, h2), o2 = cloudD(p + vec3(0.0, 520.0, 0.0), 1, h2);
  float topVis = exp(-(o1*170.0 + o2*400.0) * uLook2.x * 1.3);
  vec3 amb = (ambTop * topVis * (0.40 + 0.60*hc) + ambBot * (0.34 + 0.2*hc)) * uLook.w;
  return uSunCol * (uLook.z * 1.25 * ms * powder) + amb * mix(0.78, 1.0, hc);
}
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  vec2 nd = vUv*2.0 - 1.0;
  float az = uView.x + nd.x*uView.y, el = uView.z + nd.y*uView.w;
  vec3 rd = vec3(sin(az)*cos(el), sin(el), -cos(az)*cos(el));
  vec3 ro = uCam;
  vec3 sky = atmoSky(rd);
  if (rd.y < -0.012) { o = vec4(atmoHaze(rd), 1e6); return; }
  // high cirrus: thin streaky ice cloud far above the cumulus deck, drifting on a different wind
  {
    float tc = hitAlt(ro, rd, 9800.0);
    if (rd.y > 0.0 && tc > 0.0 && tc < 160000.0) {
      vec3 pc = ro + rd*tc; vec2 q = pc.xz + vec2(uCloudP.x*44.0, uCloudP.x*12.0);
      vec2 wr = textureLod(tWeather, q/27000.0 + vec2(0.61, 0.33), 0.0).rg - 0.5;        // bend the fibres so they are not ruler-straight
      q += wr * 5200.0;
      float lf = textureLod(tWeather, q/61000.0 + vec2(0.21, 0.57), 0.0).g;
      float st = textureLod(tDetail, vec3(q.x/15000.0, 0.37, q.y/3600.0), 0.0).r*0.65 + textureLod(tDetail, vec3(q.x/6100.0, 0.71, q.y/1700.0), 0.0).g*0.35;
      float ci = smoothstep(0.28, 0.72, lf + uCirrus.x) * smoothstep(0.30, 0.78, st) * (0.45 + 0.55*smoothstep(0.3, 0.7, wr.x + 0.5)) * exp(-tc/70000.0) * smoothstep(0.0, 0.10, rd.y);
      float fw = pow(max(dot(rd, uSunDir), 0.0), 3.0);
      sky = mix(sky, uSunCol*(1.25 + 1.2*fw) + vec3(0.10, 0.13, 0.18), ci*0.50);
    }
  }
  // v3.12: altocumulus - a thin, patchy second deck above the cumulus tops: rows of small billows lit from the side,
  // seen through the gaps of the cumulus and above them. Behind the cumulus, so it is composited into the sky first.
  if (uAlto.w > 0.0 && rd.y > 0.0) {
    float h0 = uAlto.y, h1 = uAlto.y + uAlto.z;
    float ta = hitAlt(ro, rd, h0), tb = hitAlt(ro, rd, h1);
    if (ta > 0.0 && ta < 140000.0) {
      float cosA = dot(rd, uSunDir), aT = 1.0; vec3 aC = vec3(0.0);
      float st = (tb - ta)/10.0, jj = ign(gl_FragCoord.xy + 7.0);
      vec3 hz = atmoHaze(rd);
      float phA = 0.55 + 0.45*mix(hg(cosA, 0.62), hg(cosA, -0.22), 0.42);
      for (int k = 0; k < 10; k++) {
        float hn = (float(k) + jj)/10.0;
        vec3 pa = ro + rd*(ta + st*(float(k) + jj));
        vec2 q = pa.xz + uCloudP.zw*uCloudP.x*1.7;
        float cov = textureLod(tWeather, q/23000.0 + vec2(0.29, 0.83), 0.0).r*0.7 + textureLod(tWeather, q/9000.0 + vec2(0.61, 0.17), 0.0).g*0.3;
        vec3 nq = vec3(q.x, hn*700.0, q.y);
        float sh = textureLod(tBase, nq/3600.0, 0.0).r, det = textureLod(tDetail, nq/620.0, 0.0).g;
        float d = clamp((sh*0.85 + det*0.30 - 1.05 + smoothstep(0.30, 0.78, cov + uAlto.x)*0.75)*3.0, 0.0, 1.0)
                * smoothstep(0.0, 0.35, hn)*smoothstep(1.0, 0.55, hn);
        if (d > 0.002) {
          float a = 1.0 - exp(-d*uAlto.w*st);
          float lit = mix(0.45, 1.0, exp(-d*2.2*(1.0 - hn)));                       // billow tops lit, undersides in their own shade
          vec3 Lc = uSunCol*(uLook.z*uAltoL*min(phA, 2.2)*lit) + vec3(0.55, 0.61, 0.71)*(0.50 + 0.22*hn);
          { float ns = smoothstep(0.55, 0.97, cosA)*uStorm.w; Lc *= mix(mix(1.0, uStorm.x, 0.6), 1.0, ns); }
          Lc = mix(hz, Lc, exp(-(ta + st*float(k))/42000.0));
          aC += aT*a*Lc; aT *= 1.0 - a;
          if (aT < 0.02) break;
        }
      }
      sky = aC + aT*sky;
    }
  }
  float t0 = hitAlt(ro, rd, uCloudQ.x), t1 = min(hitAlt(ro, rd, uCloudQ.y), MAXD);
  vec3 C = vec3(0.0); float T = 1.0, dAcc = 0.0, wAcc = 0.0;
  if (t0 < MAXD && t1 > t0) {
    float cosT = dot(rd, uSunDir);
    float j = ign(gl_FragCoord.xy + uJit*vec2(37.0, 17.0));
    float t = t0; vec3 hz = atmoHaze(rd);
    for(int i=0;i<350;i++){
      float ds = max(32.0, t*0.0092);
      float tt = t + ds*j;
      vec3 p = ro + rd*tt;
      float hh; float d = cloudD(p, 0, hh);
      if (d > 0.002) {
        vec3 L = cloudLight(p, d, hh, cosT);
        float fT = exp(-tt * (1.0/30000.0));
        L = mix(hz, L, fT);
        L *= mix(1.0, uStorm.y, smoothstep(4000.0, 18000.0, tt));  // far clouds over the range are heavier and darker, like a storm front
        { float nearSun = smoothstep(0.55, 0.97, cosT)*uStorm.w;      // the gap round the sun stays bright
          L *= mix(uStorm.x, 1.0, nearSun);
          L = mix(L, L*vec3(0.80, 0.88, 1.0)*dot(L, vec3(0.30, 0.58, 0.12))/max(dot(L*vec3(0.80, 0.88, 1.0), vec3(0.30, 0.58, 0.12)), 1e-4), uStorm.z*(1.0 - nearSun)); }
        float a = 1.0 - exp(-d * uLook.x * ds);
        C += T * a * L; dAcc += T*a*tt; wAcc += T*a;
        T *= 1.0 - a;
        if (T < 0.012) { T = 0.0; break; }
      }
      t += ds; if (t > t1) break;
    }
  }
  // fade everything into horizon haze
  float hf = smoothstep(-0.012, 0.035, rd.y);
  vec3 col = C + T*sky;
  col = mix(atmoHaze(rd), col, hf);
  o = vec4(col, wAcc > 0.02 ? dAcc/wAcc : 1e6);
}`;

// A sky window is addressed by azimuth/elevation, so it can face any way and be as wide as a shot needs.
// view = (centre azimuth, half width, centre elevation, half height), azimuth 0 looks down -Z, positive to +X.
export function skyView(azMin, azMax, elTop) {
  const D = Math.PI / 180, elBot = -1.5 * D, top = Math.max(elTop, 22 * D);
  const half = Math.max((azMax - azMin) / 2, 30 * D);
  return new THREE.Vector4((azMin + azMax) / 2, half, (top + elBot) / 2, (top - elBot) / 2);
}
// window that contains everything a set of camera poses can see: [{pos, look, fov}] (fov vertical, degrees)
export function skyViewFor(poses, aspect = 21 / 9) {
  const D = Math.PI / 180; let a0 = 1e9, a1 = -1e9, eTop = -1e9;
  for (const c of poses) {
    const dx = c.look[0] - c.pos[0], dy = c.look[1] - c.pos[1], dz = c.look[2] - c.pos[2], l = Math.hypot(dx, dy, dz);
    const az = Math.atan2(dx, -dz), el = Math.asin(dy / l), vh = c.fov * D / 2, hh = Math.atan(Math.tan(vh) * aspect);
    const top = Math.min(el + vh + 3 * D, 80 * D), w = hh / Math.cos(Math.min(Math.max(Math.abs(top), Math.abs(el - vh)), 62 * D)) + 5 * D;
    a0 = Math.min(a0, az - w); a1 = Math.max(a1, az + w); eTop = Math.max(eTop, top);
  }
  return skyView(a0, a1, eTop);
}

export class Sky {
  constructor(renderer, opts = {}) {
    this.r = renderer;
    this.W = opts.w || 1680; this.H = opts.h || 668;
    this.cols = 8; this.rows = 4;
    const n = makeNoise(renderer);
    this.noise = n;
    U.tWeather.value = n.weather.texture;
    // three slots: A is on screen, B is the one it replaced (cross-faded out), W is being rendered
    this.slot = [0, 1, 2].map(() => ({ rt: rt(this.W, this.H), view: new THREE.Vector4(0, 0.8, 0.3, 0.33), pos: new THREE.Vector3(), time: 0 }));
    this.iA = 0; this.iB = 1; this.iW = 2;
    this.cloudP = { value: U.uCloudP.value.clone() };
    this.pass = new FSPass(CLOUD_FRAG, {
      ...U, uCloudP: this.cloudP,
      tBase: { value: n.base.texture }, tDetail: { value: n.detail.texture },
      uView: { value: new THREE.Vector4() },
      uCam: { value: new THREE.Vector3(0, 2, 0) }, uLook: { value: new THREE.Vector4(0.09, 0.40, 3.8, 0.98) }, uStorm: { value: new THREE.Vector4(1, 0.48, 0, 0) }, uLook2: { value: new THREE.Vector4(0.006, 2.5, 0.5, 0.55) }, uShape: { value: new THREE.Vector2(1, 10400) }, uAlto: { value: new THREE.Vector4(...(new URLSearchParams(location.search).get('alto') || '-0.26,7300,600,0.0012').split(',').map(Number)) }, uAltoL: { value: Number(new URLSearchParams(location.search).get('altol') || 0.5) }, uJit: { value: 0 }, uCirrus: { value: new THREE.Vector4(0.22, 0, 0, 0) },
    });
    this.done = this.total = this.cols * this.rows; this.busy = false; this.mix = 1; this.fade = 0; this.key = 0;
  }
  get A() { return this.slot[this.iA]; }
  get B() { return this.slot[this.iB]; }
  _bind(s) {
    const u = this.pass.u;
    this.cloudP.value.copy(U.uCloudP.value); this.cloudP.value.x = s.time;
    u.uView.value.copy(s.view); u.uCam.value.copy(s.pos); u.uJit.value = (this.key++) % 16;
  }
  _tile(i) {
    const tw = Math.ceil(this.W / this.cols), th = Math.ceil(this.H / this.rows);
    const x = (i % this.cols) * tw, y = Math.floor(i / this.cols) * th, target = this.slot[this.iW].rt;
    target.scissorTest = true; target.scissor.set(x, y, tw, th); target.viewport.set(0, 0, this.W, this.H);
    this.pass.render(this.r, target);
  }
  // start rendering a new sky into the work slot
  prepare(view, pos, time) {
    const s = this.slot[this.iW];
    s.view.copy(view); s.pos.copy(pos); s.time = time;
    this._bind(s); this.done = 0; this.busy = true;
  }
  // render tiles until `frac` of the job is done (at most `max` tiles per call)
  pump(frac = 1, max = 8) {
    if (!this.busy) return 1;
    const want = Math.min(this.total, Math.ceil(frac * this.total));
    let n = 0;
    if (this.done < want) { this._restore(); while (this.done < want && n < max) { this._tile(this.done++); n++; } this.r.setRenderTarget(null); }
    return this.done / this.total;
  }
  _restore() { const s = this.slot[this.iW], u = this.pass.u; this.cloudP.value.copy(U.uCloudP.value); this.cloudP.value.x = s.time; u.uView.value.copy(s.view); u.uCam.value.copy(s.pos); }
  // put the prepared sky on screen: instantly at a cut, or cross-faded over `fade` seconds
  promote(fade = 0) {
    if (!this.busy) return;
    if (this.done < this.total) this.pump(1, this.total);
    const a = this.iA; this.iA = this.iW; this.iW = this.iB; this.iB = a;
    this.busy = false; this.fade = fade; this.mix = fade > 0 ? 0 : 1;
  }
  // render a sky and show it straight away (start-up, stills, seeking)
  setCurrent(view, pos, time) { this.prepare(view, pos, time); this.promote(0); }
  async setCurrentAsync(view, pos, time) {
    this.prepare(view, pos, time);
    while (this.pump(1, 4) < 1) await new Promise(requestAnimationFrame);
    this.promote(0);
  }
  tick(dt) { if (this.mix < 1) this.mix = this.fade > 0 ? Math.min(1, this.mix + dt / this.fade) : 1; }
}

// ---------------------------------------------------------------------------------
// Low-frequency environment for image-based lighting (sky + lit cloud deck + warm ground bounce)
// ---------------------------------------------------------------------------------
export function makeEnvironment(renderer) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { ...U },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */`
      varying vec3 vD;
      ${NOISE}
      ${ATMO}
      void main(){
        vec3 d = normalize(vD);
        vec3 c = atmoSky(d);
        if (d.y > 0.0) {
          vec2 q = d.xz / (d.y + 0.12);
          float cl = smoothstep(0.38, 0.72, fbm2(q*0.9 + 3.0));
          float lit = 0.5 + 0.5*dot(normalize(d.xz + 1e-4), normalize(uSunDir.xz));
          vec3 cc = mix(vec3(0.62,0.60,0.58), vec3(1.75,1.62,1.40), lit*lit);
          c = mix(c, cc, cl * smoothstep(0.0, 0.25, d.y) * 0.85);
        } else {
          vec3 g = vec3(0.50, 0.37, 0.22) * (0.75 + 0.5*max(dot(normalize(d.xz + 1e-4), -normalize(uSunDir.xz)), 0.0));
          c = mix(c, g, smoothstep(0.0, -0.12, d.y));
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(scene, 0, 0.1, 200).texture;
  pm.dispose(); mat.dispose();
  return env;
}
