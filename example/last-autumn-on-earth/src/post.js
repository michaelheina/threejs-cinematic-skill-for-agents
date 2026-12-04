import * as THREE from 'three';
import { FSPass, rt, U } from './core.js';
import { ATMO } from './glsl.js';

const DEPTH_FN = /* glsl */`
uniform sampler2D tDepth; uniform vec4 uProj;   // tanX, tanY, near, far
float linZ(float d){ return uProj.z*uProj.w / (uProj.w - d*(uProj.w - uProj.z)); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
uniform float uEdge;   // extra blur (px) at the frame edges, like the soft field of an anamorphic lens
float edgeCoc(vec2 uv){ vec2 p = uv*2.0 - 1.0; return uEdge * smoothstep(0.28, 1.22, p.x*p.x + p.y*p.y*0.26); }
`;

// --- scalable ambient obscurance (half res) -----------------------------------
const AO_FRAG = DEPTH_FN + /* glsl */`
uniform vec2 uRes; uniform float uFrame; uniform vec2 uAO;   // radius (m), intensity
vec3 posAt(vec2 uv){ float z = linZ(texture(tDepth, uv).r); return vec3((uv*2.0 - 1.0)*uProj.xy*z, z); }
void main(){
  float d0 = texture(tDepth, vUv).r;
  if (d0 >= 0.999999) { o = vec4(1.0, 1e4, 0.0, 1.0); return; }
  vec3 P = posAt(vUv);
  if (P.z > 1200.0) { o = vec4(1.0, P.z, 0.0, 1.0); return; }
  vec2 px = 1.0/uRes;
  vec3 pr = posAt(vUv + vec2(px.x, 0.0)), pl = posAt(vUv - vec2(px.x, 0.0));
  vec3 pu = posAt(vUv + vec2(0.0, px.y)), pd = posAt(vUv - vec2(0.0, px.y));
  vec3 dx = abs(pr.z - P.z) < abs(P.z - pl.z) ? pr - P : P - pl;
  vec3 dy = abs(pu.z - P.z) < abs(P.z - pd.z) ? pu - P : P - pd;
  vec3 N = normalize(cross(dy, dx));
  float R = uAO.x * clamp(P.z*0.022, 0.30, 3.2);
  float rU = min(R / (P.z*uProj.x) * 0.5, 0.05);
  float asp = uRes.x/uRes.y;
  float ang = ign(gl_FragCoord.xy + uFrame*5.0) * 6.2831853, sum = 0.0;
  for(int i=0;i<12;i++){
    float fi = (float(i) + 0.5)/12.0, a = ang + float(i)*2.39996;
    vec3 v = posAt(vUv + vec2(cos(a), sin(a)*asp) * rU * sqrt(fi)) - P;
    float vv = dot(v, v), vn = dot(v, N);
    float f = max(R*R - vv, 0.0);
    sum += f*f*f * max((vn - 0.012*P.z - 0.02) / (vv + 0.01), 0.0);
  }
  float A = max(0.0, 1.0 - sum * (5.0 / (pow(R, 6.0) * 12.0)) * uAO.y);
  A = mix(A, 1.0, smoothstep(500.0, 1200.0, P.z));
  o = vec4(A, P.z, 0.0, 1.0);
}`;
const AO_BLUR = /* glsl */`
uniform sampler2D tAO; uniform vec2 uDir;
void main(){
  vec2 c = texture(tAO, vUv).rg; float s = c.r, w = 1.0;
  for(int i=-3;i<=3;i++){ if (i == 0) continue;
    vec2 t = texture(tAO, vUv + uDir*float(i)).rg;
    float k = exp(-float(i*i)*0.18) * exp(-abs(t.g - c.g) / (0.04*c.g + 0.08));
    s += t.r*k; w += k; }
  o = vec4(s/w, c.g, 0.0, 1.0);
}`;

// --- sky backdrop drawn inside the MSAA scene pass. Each sky texture is an azimuth/elevation window rendered from
// its own point and time; it is re-projected for the current camera position and for cloud drift since then. ---
const SKYBG_FRAG = ATMO + /* glsl */`
uniform sampler2D tSkyA, tSkyB;
uniform float uMix; uniform vec3 uCamR, uCamU, uCamF, uCamP; uniform vec2 uTan;
uniform vec4 uViewA, uViewB; uniform vec3 uPosA, uPosB, uWind; uniform vec2 uShift; uniform vec4 uFlash;
vec2 skyUV(vec3 d, vec4 v){
  float az = atan(d.x, -d.z) - v.x; az -= 6.2831853*floor(az/6.2831853 + 0.5);
  return vec2(az/v.y, (asin(clamp(d.y, -1.0, 1.0)) - v.z)/v.w)*0.5 + 0.5;
}
vec4 skyAt(sampler2D t, vec3 d, vec4 v, vec3 off){
  vec2 uv = skyUV(d, v); float dist = texture(t, uv).a;
  float w = smoothstep(0.0, 0.035, min(min(uv.x, 1.0 - uv.x), 1.0 - uv.y));
  if (dist < 50000.0) uv = skyUV(normalize(d*dist + off), v);
  vec2 e = 0.75 / vec2(textureSize(t, 0));
  vec3 c = texture(t, uv).rgb*0.36 + (texture(t, uv + e).rgb + texture(t, uv - e).rgb + texture(t, uv + vec2(e.x, -e.y)).rgb + texture(t, uv + vec2(-e.x, e.y)).rgb)*0.16;
  return vec4(mix(atmoSky(d), c, w), w * smoothstep(4000.0, 9000.0, dist) * (1.0 - step(90000.0, dist)));   // a: far cloud (lit by the storm)
}
void main(){
  vec2 n = vUv*2.0 - 1.0;
  vec3 d = normalize(uCamF + uCamR*(n.x*uTan.x) + uCamU*(n.y*uTan.y));
  vec3 c;
  if (d.y < -0.012) c = atmoHaze(d);
  else {
    vec4 a = skyAt(tSkyA, d, uViewA, uCamP - uPosA + uWind*uShift.x);
    if (uMix < 0.999) a = mix(skyAt(tSkyB, d, uViewB, uCamP - uPosB + uWind*uShift.y), a, uMix);
    c = a.rgb;
    // distant lightning: the far cloud lights up from inside around the strike, brightest where it is thickest (darkest)
    if (uFlash.w > 0.0) {
      float g = exp(-(1.0 - dot(d, uFlash.xyz))*58.0) + 0.14*exp(-(1.0 - dot(d, uFlash.xyz))*10.0);
      c *= 1.0 + uFlash.w * a.a * g * vec3(3.2, 3.4, 4.0);
    }
  }
  o = vec4(c, 1.0);
}`;
// --- shadowed in-scattering ("volumetric light shafts"), half resolution ------------------------------------------------
// The haze added by atmoApply assumes the whole air column is sunlit. Here each view ray is marched through the same height
// fog, and at every step we ask whether the sun reaches that bit of air: the cloud-shadow map (big beams falling through gaps
// in the overcast across the plain) and the sun's shadow map (the tower's shadow standing in the dusty air). The output is
// the in-scattering the shadowed air should NOT have had, weighted toward the sun by a forward-scattering dust phase - the
// approach of RDR2/GTA VI far-field volumetrics (raymarch, shadow-map visibility, background transmittance), simplified.
const VOL_FRAG = DEPTH_FN + ATMO + /* glsl */`
precision highp sampler2DShadow;
uniform sampler2DShadow tSunSM; uniform mat4 uSunM; uniform vec4 uVol, uDust;   // uVol: x strength, y max distance (m), z shadow map on, w beam break-up; uDust: x density (1/m), y height scale (m)
uniform vec3 uCamR, uCamU, uCamF, uCamP;
float hg(float mu, float g){ float d = 1.0 + g*g - 2.0*g*mu; return (1.0 - g*g)/(d*sqrt(d)); }   // isotropic = 1
void main(){
  float d0 = texture(tDepth, vUv).r;
  float z = d0 >= 0.999999 ? 1e6 : linZ(d0);
  vec3 wd = uCamR*((vUv.x*2.0 - 1.0)*uProj.x) + uCamU*((vUv.y*2.0 - 1.0)*uProj.y) + uCamF;   // world ray per metre of view depth
  float len = length(wd); vec3 dir = wd/len;
  float L = min(z*len, uVol.y), b = uFogP.y;
  float ph = mix(1.0, hg(dot(dir, normalize(uSunDir)), 0.55), 0.6);
  float j = ign(gl_FragCoord.xy), T = 1.0, I0 = 0.0, Iv = 0.0, Tx = 1.0, Ix = 0.0;
  const int N = 36;
  for (int i = 0; i < N; i++) {
    float u = (float(i) + j)/float(N), t = L*u*u, ds = L*2.0*u/float(N);   // steps packed near the camera
    vec3 p = uCamP + dir*t;
    float mist = 0.45 + 1.1*texture(tWeather, p.xz/5200.0 + vec2(uCloudP.x*0.0004, 0.13)).g;
    float sig = uFogP.x*mist*exp(-b*(p.y - uFogP.z)) + uFogP.w;
    // cloud shadow in the air, broken up at the scale of the gaps between cloud cells (a few hundred metres) so the
    // lit air between the shadows reads as separate beams slanting down from the overcast
    float tc = (uCloudQ.x + 600.0 - p.y)/max(uSunDir.y, 0.05);
    vec2 cxz = p.xz + uSunDir.xz*tc + uCloudP.zw*uCloudP.x;
    float gap = texture(tWeather, cxz/1500.0 + vec2(0.31, 0.77)).r*0.65 + texture(tWeather, cxz/700.0 + vec2(0.12, 0.55)).r*0.35;
    float csh = clamp(atmoCloudShadow(p) + uVol.w*(0.5 - smoothstep(0.38, 0.62, gap)), 0.0, 1.0);
    float vis = 1.0 - 0.9*csh;
    if (uVol.z > 0.5) {
      vec4 sc = uSunM*vec4(p, 1.0); vec3 s = sc.xyz/sc.w;
      if (s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 && s.z < 1.0) {
        // soft look-up (4 rotated taps ~0.4 m apart), then cubed: for the air a leaf counts darker than for what it lights,
        // so the beams come from the gaps between the crowns rather than a grey wash under them
        float ra = j*6.2832 + float(i)*2.4, rr = 0.0014; vec2 o1 = vec2(cos(ra), sin(ra))*rr, o2 = vec2(-o1.y, o1.x);
        float sv = 0.25*(texture(tSunSM, vec3(s.xy + o1, s.z - 0.0015)) + texture(tSunSM, vec3(s.xy - o1, s.z - 0.0015))
                       + texture(tSunSM, vec3(s.xy + o2, s.z - 0.0015)) + texture(tSunSM, vec3(s.xy - o2, s.z - 0.0015)));
        vis *= sv*sv*sv;
      }
    }
    float a = sig*ds*T; I0 += a; Iv += a*vis; T *= exp(-sig*ds);
    float sx = uDust.x*exp(-max(p.y, 0.0)/uDust.y);              // extra dust that only the volume pass sees: lit beams, dark lanes
    Ix += sx*ds*Tx*T*vis*smoothstep(4.0, 9.0, t); Tx *= exp(-sx*ds);   // the first metres from the lens stay clear, so near things keep crisp edges against the brightest air
  }
  o = vec4((Iv - I0)*ph*uVol.x, Ix*ph*uVol.x, mix(1.0, Tx, uVol.x), z);
}`;

// depth-aware 7-tap blur of the half-res volume result (hides the per-pixel dither of the march)
const VOLBLUR_FRAG = /* glsl */`
uniform sampler2D tVol; uniform vec2 uDir;
void main(){
  vec4 c = texture(tVol, vUv); float z0 = c.w, ws = 1.0; vec3 acc = c.xyz;
  for (int i = -3; i <= 3; i++) { if (i == 0) continue;
    vec4 s = texture(tVol, vUv + uDir*float(i)*1.5);
    float w = exp(-0.18*float(i*i)) / (1.0 + abs(s.w - z0)/(0.03*min(z0, 2e4) + 0.3)*8.0);
    acc += s.xyz*w; ws += w; }
  o = vec4(acc/ws, z0);
}`;

const COMP_FRAG = DEPTH_FN + ATMO + /* glsl */`
uniform sampler2D tScene, tAO, tVol; uniform vec2 uVolRes; uniform float uVolOn; uniform vec3 uCamR, uCamU, uCamF, uCamP;
uniform float uTime; uniform vec3 uHeatA[2], uHeatB[2]; uniform vec4 uHeat;   // nozzle hot-air segments; x on, y px strength, z horizon shimmer px, w frame scale
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)))*43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
  return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
vec2 wob(vec2 p){ return vec2(vn(p) - vn(p + vec2(0.0, 1.7)), vn(p + vec2(3.1, 0.0)) - vn(p + vec2(4.2, 2.3))); }
// closest approach of the view ray (from the camera, up to the surface) to a segment: returns (distance, s along segment)
vec2 raySeg(vec3 ro, vec3 rd, float tMax, vec3 a, vec3 b){
  vec3 ab = b - a, ao = ro - a; float A = dot(ab, ab), B = dot(ab, rd), C = dot(ab, ao), E = dot(rd, ao), den = A - B*B;
  float s0 = clamp((C - B*E)/max(den, 1e-6), 0.0, 1.0), t = clamp(B*s0 - E, 0.0, tMax);
  s0 = clamp((dot(ro + rd*t - a, ab))/A, 0.0, 1.0); t = clamp(dot(a + ab*s0 - ro, rd), 0.0, tMax);
  return vec2(length(ro + rd*t - (a + ab*s0)), s0);
}
void main(){
  vec2 uv = vUv;
  float dH = texture(tDepth, vUv).r, zH = dH >= 0.999999 ? 1e6 : linZ(dH);
  vec3 wdH = uCamR*((vUv.x*2.0 - 1.0)*uProj.x) + uCamU*((vUv.y*2.0 - 1.0)*uProj.y) + uCamF; float lH = length(wdH); vec3 dirH = wdH/lH;
  vec2 px = 1.0/vec2(textureSize(tScene, 0));
  if (uHeat.x > 0.5) {        // heat haze: the hot exhaust bends the light from whatever lies behind it
    float amt = 0.0;
    for (int k = 0; k < 2; k++) {
      vec2 q = raySeg(uCamP, dirH, min(zH*lH, 400.0), uHeatA[k], uHeatB[k]);
      float R = 0.22 + 0.75*q.y;
      amt = max(amt, (1.0 - smoothstep(0.0, R, q.x))*pow(1.0 - q.y, 1.3)*smoothstep(0.0, 0.08, q.y));
    }
    uv += wob(gl_FragCoord.xy/(15.0*uHeat.w) + vec2(0.0, -uTime*7.0))*px*uHeat.y*uHeat.w*amt;
  }
  if (uHeat.z > 0.0) {        // shimmer over the hot ground far away, where rays graze the plain
    float far = smoothstep(900.0, 4500.0, zH)*(1.0 - smoothstep(0.0, 0.045, abs(dirH.y)))*(dH < 0.999999 ? 1.0 : 0.35);
    uv += vec2(0.25, 1.0)*wob(gl_FragCoord.xy/vec2(9.0, 3.0)/uHeat.w + vec2(uTime*0.6, -uTime*2.6))*px*uHeat.z*uHeat.w*far;
  }
  vec3 c = texture(tScene, uv).rgb * texture(tAO, uv).r;
  if (uVolOn > 0.5) {
    float d0 = texture(tDepth, vUv).r, z0 = d0 >= 0.999999 ? 1e6 : linZ(d0);
    vec2 hp = vUv*uVolRes - 0.5, f = fract(hp), b0 = (floor(hp) + 0.5)/uVolRes;
    vec3 acc3 = vec3(0.0); float wsum = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 off = vec2(float(k & 1), float(k >> 1));
      vec4 s = texture(tVol, b0 + off/uVolRes);
      float wb = mix(1.0 - f.x, f.x, off.x)*mix(1.0 - f.y, f.y, off.y) + 1e-3;
      float wz = 1.0/(1e-3 + abs(s.w - z0)/(0.04*min(z0, 2e4) + 0.3));
      acc3 += s.xyz*wb*wz; wsum += wb*wz;
    }
    vec3 dir = normalize(uCamR*((vUv.x*2.0 - 1.0)*uProj.x) + uCamU*((vUv.y*2.0 - 1.0)*uProj.y) + uCamF);
    vec3 v = acc3/wsum, hz = atmoHaze(dir);
    c = max(c*v.z + hz*0.62*v.x + hz*vec3(1.05, 0.98, 0.90)*v.y, c*0.25);
    if (uVolOn > 1.5) c = vec3(v.y*3.0, -v.x*3.0, 0.0);
  }
  o = vec4(c, 1.0);
}`;

// --- depth of field with oval (anamorphic) bokeh ---------------------------------
const COC_FRAG = DEPTH_FN + /* glsl */`
uniform vec2 uRes; uniform vec3 uDof;
void main(){
  float m = 0.0;
  for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){
    float z = linZ(texture(tDepth, vUv + vec2(float(x), float(y))*1.25/uRes).r);
    m = max(m, min(uDof.x*abs(1.0/z - 1.0/uDof.y), uDof.z));
  }
  o = vec4(min(m + edgeCoc(vUv), uDof.z)/uDof.z);
}`;
const DOF_FRAG = DEPTH_FN + /* glsl */`
uniform sampler2D tColor, tCoc; uniform vec2 uRes; uniform vec3 uDof;   // K, focus, max px
float coc(float z, vec2 uv){ return min(uDof.x*abs(1.0/z - 1.0/uDof.y) + edgeCoc(uv), uDof.z); }
void main(){
  vec3 col = texture(tColor, vUv).rgb;
  if (texture(tCoc, vUv).r*uDof.z < 0.45) { o = vec4(col, 1.0); return; }
  float z0 = linZ(texture(tDepth, vUv).r), c0 = coc(z0, vUv), tot = 1.0, radius = 0.75;
  float stepK = max(1.35, uDof.z*uDof.z/112.0);         // 56 samples reach the largest blur radius
  float rot = ign(gl_FragCoord.xy)*6.2831853;
  for(int i=0;i<56;i++){
    if (radius >= uDof.z) break;
    float a = rot + float(i)*2.39996323;
    vec2 tc = vUv + vec2(cos(a)*0.60, sin(a)) * radius / uRes;
    float zs = linZ(texture(tDepth, tc).r), cs = coc(zs, tc);
    if (zs > z0) cs = min(cs, c0*2.0);
    float m = smoothstep(radius - 0.5, radius + 0.5, cs);
    col += mix(col/tot, texture(tColor, tc).rgb, m); tot += 1.0;
    radius += stepK/radius;
  }
  o = vec4(col/tot, 1.0);
}`;

// --- camera motion blur: reproject each pixel with last frame's camera, blur along that vector (180° shutter at 24 fps) ---
const MB_FRAG = DEPTH_FN + /* glsl */`
uniform sampler2D tColor; uniform mat4 uReproj, uInvVP; uniform vec2 uRes; uniform float uShutter, uMaxPx; uniform vec4 uObj;   // uObj: a body moving with the camera (xyz, radius) - not smeared
void main(){
  vec3 c = texture(tColor, vUv).rgb;
  float dz = texture(tDepth, vUv).r*2.0 - 1.0;
  vec4 prev = uReproj * vec4(vUv*2.0 - 1.0, dz, 1.0);
  if (uObj.w > 0.0) { vec4 wp = uInvVP * vec4(vUv*2.0 - 1.0, dz, 1.0); vec3 w3 = wp.xyz/wp.w; if (distance(w3, uObj.xyz) < uObj.w && w3.y > uObj.y - 0.75) { o = vec4(c, 1.0); return; } }   // the bike, not the ground under it
  vec2 vel = (vUv - (prev.xy/prev.w*0.5 + 0.5)) * uShutter;
  float sp = length(vel*uRes);
  if (sp < 0.7 || prev.w <= 0.0) { o = vec4(c, 1.0); return; }
  vel *= min(1.0, uMaxPx/sp);
  // v3.9: depth-aware gather - a sample nearer than this pixel is skipped, so the sky round the tower is smeared only
  // with sky. (It used to pick up the rocket along the sky's own velocity: a ghost copy of every edge, the red band
  // running out into the air, and a halo that crawled as the frame time wobbled.)
  float j = ign(gl_FragCoord.xy) - 0.5, zc = dz >= 0.999999 ? 1e7 : linZ(texture(tDepth, vUv).r); vec3 acc = vec3(0.0); float ws = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 uv2 = vUv + vel*((float(i) + 0.5 + j)/16.0 - 0.5);
    float d2 = texture(tDepth, uv2).r, z2 = d2 >= 0.999999 ? 1e7 : linZ(d2);
    float w = step(zc*0.93, z2);
    acc += texture(tColor, uv2).rgb*w; ws += w;
  }
  o = vec4(ws > 0.5 ? acc/ws : c, 1.0);
}`;
// --- slow exposure adaptation (the camera "eye" settling as cloud shadows cross the scene) ---
const EXPO_FRAG = /* glsl */`
uniform sampler2D tSrc, tPrev; uniform float uK, uInit;
void main(){
  vec3 a = texture(tSrc, vec2(0.3, 0.35)).rgb + texture(tSrc, vec2(0.7, 0.35)).rgb + texture(tSrc, vec2(0.3, 0.7)).rgb + texture(tSrc, vec2(0.7, 0.7)).rgb + texture(tSrc, vec2(0.5, 0.5)).rgb*2.0;
  float lum = max(dot(a/6.0, vec3(0.2126, 0.7152, 0.0722)), 0.02);
  vec2 p = texture(tPrev, vec2(0.5)).rg;
  if (uInit > 0.5) { o = vec4(1.0, lum, 0.0, 1.0); return; }
  float key = mix(p.g, lum, uK*0.02);
  float target = clamp(pow(key/lum, 0.55), 0.84, 1.22);
  o = vec4(mix(p.r, target, uK), key, 0.0, 1.0);
}`;

// --- bloom (mip chain), anamorphic streaks, ghosts -------------------------------
const DOWN_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKaris;
vec3 S(vec2 d){ return texture(tSrc, vUv + d*uTexel).rgb; }
float kw(vec3 c){ return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))); }
void main(){
  vec3 a = S(vec2(-2,2)), b = S(vec2(0,2)), c = S(vec2(2,2)), d = S(vec2(-2,0)), e = S(vec2(0,0)), f = S(vec2(2,0));
  vec3 g = S(vec2(-2,-2)), h = S(vec2(0,-2)), i = S(vec2(2,-2)), j = S(vec2(-1,1)), k = S(vec2(1,1)), l = S(vec2(-1,-1)), m = S(vec2(1,-1));
  if (uKaris > 0.5) {
    vec3 g0 = (a+b+d+e)*0.25, g1 = (b+c+e+f)*0.25, g2 = (d+e+g+h)*0.25, g3 = (e+f+h+i)*0.25, g4 = (j+k+l+m)*0.25;
    float w0 = kw(g0), w1 = kw(g1), w2 = kw(g2), w3 = kw(g3), w4 = kw(g4);
    float ws = 0.125*(w0+w1+w2+w3) + 0.5*w4;
    o = vec4(((g0*w0 + g1*w1 + g2*w2 + g3*w3)*0.125 + g4*w4*0.5) / ws, 1.0);
  } else {
    o = vec4(e*0.125 + (a+c+g+i)*0.03125 + (b+d+f+h)*0.0625 + (j+k+l+m)*0.125, 1.0);
  }
}`;
const UP_FRAG = /* glsl */`
uniform sampler2D tSrc, tAdd; uniform vec2 uTexel; uniform float uW;
void main(){
  vec2 t = uTexel;
  vec3 s = texture(tSrc, vUv).rgb*4.0;
  s += (texture(tSrc, vUv + vec2(t.x,0)).rgb + texture(tSrc, vUv - vec2(t.x,0)).rgb + texture(tSrc, vUv + vec2(0,t.y)).rgb + texture(tSrc, vUv - vec2(0,t.y)).rgb)*2.0;
  s += texture(tSrc, vUv + t).rgb + texture(tSrc, vUv - t).rgb + texture(tSrc, vUv + vec2(t.x,-t.y)).rgb + texture(tSrc, vUv + vec2(-t.x,t.y)).rgb;
  o = vec4(mix(texture(tAdd, vUv).rgb, s/16.0, uW), 1.0);
}`;
// Streak / ghost source. It is taken from the pre-filtered half-res bloom level (so a lone hot pixel cannot light a
// streak), thresholded, softened vertically and smoothed over time (so a source flickering behind leaves or birds
// dims and returns gently instead of blinking a line across the frame).
const BRIGHT_FRAG = /* glsl */`
uniform sampler2D tSrc; uniform vec2 uTexel; uniform vec2 uTh;   // threshold, clamp
vec3 pick(vec2 uv){ vec3 c = min(texture(tSrc, uv).rgb, vec3(uTh.y)); float l = max(c.r, max(c.g, c.b)); return c * max(l - uTh.x, 0.0) / max(l, 1e-4); }
void main(){
  o = vec4((pick(vUv + uTexel*vec2(0.5, 0.5)) + pick(vUv + uTexel*vec2(-0.5, 0.5)) + pick(vUv + uTexel*vec2(0.5, -0.5)) + pick(vUv + uTexel*vec2(-0.5, -0.5)))*0.25, 1.0);
}`;
const ACC_FRAG = /* glsl */`
uniform sampler2D tSrc, tPrev; uniform vec2 uTexel; uniform float uK;
void main(){
  vec3 c = texture(tSrc, vUv).rgb*0.40 + (texture(tSrc, vUv + vec2(0.0, uTexel.y)).rgb + texture(tSrc, vUv - vec2(0.0, uTexel.y)).rgb)*0.24
         + (texture(tSrc, vUv + vec2(0.0, 2.0*uTexel.y)).rgb + texture(tSrc, vUv - vec2(0.0, 2.0*uTexel.y)).rgb)*0.06;
  o = vec4(mix(texture(tPrev, vUv).rgb, c, uK), 1.0);
}`;
const HBLUR_FRAG = /* glsl */`
uniform sampler2D tSrc, tAdd; uniform float uTx; uniform float uUp;   // source texel width; upsample blend
void main(){
  vec3 s = texture(tSrc, vUv).rgb*0.34;
  s += (texture(tSrc, vUv + vec2(uTx*1.4, 0)).rgb + texture(tSrc, vUv - vec2(uTx*1.4, 0)).rgb)*0.24;
  s += (texture(tSrc, vUv + vec2(uTx*3.3, 0)).rgb + texture(tSrc, vUv - vec2(uTx*3.3, 0)).rgb)*0.09;
  o = vec4(uUp > 0.0 ? texture(tAdd, vUv).rgb + s*uUp : s, 1.0);
}`;

// --- light shafts: the bright sky behind the tower and the trees, smeared towards the sun (quarter res; skipped
// entirely unless the sun is in or near the frame). Fixed per-pixel jitter, so it cannot shimmer. --------------
const SHAFT_FRAG = /* glsl */`
uniform sampler2D tSrc, tDepth; uniform vec4 uSun;   // sun uv, strength, threshold
void main(){
  vec2 uv = vUv, dl = (uSun.xy - uv) * (0.92/40.0);
  uv += dl * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 acc = vec3(0.0); float dec = 1.0;
  for (int i = 0; i < 40; i++) {
    uv += dl;
    vec2 cu = clamp(uv, 0.001, 0.999);
    float sky = step(0.99999, texture(tDepth, cu).r);
    vec3 c = texture(tSrc, cu).rgb; float l = max(c.r, max(c.g, c.b));
    acc += c * (max(l - uSun.w, 0.0) / max(l, 1e-3)) * sky * dec;
    dec *= 0.955;
  }
  o = vec4(acc * (uSun.z / 40.0), 1.0);
}`;

// --- final lens + film emulation --------------------------------------------------
const FILM_FRAG = /* glsl */`
uniform sampler2D tColor, tBloom, tStreak, tGhost, tExpo, tShaft;
uniform float uPunch;   // per-shot extra contrast for the hazy open-plain shots (0 = none)
uniform vec2 uGrade;   // x vignette darkening at the edges, y how much the shadows are pulled down
uniform vec2 uRes; uniform float uTime, uFrame, uExposure, uFade; uniform vec3 uSunScr; uniform vec4 uFx;   // grain, streak, ca, distort
uniform vec4 uDbg;   // x debug view, y gate weave scale, z exposure flicker scale
uniform vec3 uTint;  // per-shot colour mood
uniform vec4 uGrain; // x amount, y grain size as a share of frame height (px at 1080 for 1.0), z colour in the grain, w model (0 = v3 noise, 1 = film)
float h1(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x+q.y)*q.z); }
float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h1(i), h1(i+vec2(1,0)), f.x), mix(h1(i+vec2(0,1)), h1(i+vec2(1,1)), f.x), f.y); }
vec3 hable(vec3 x){ return ((x*(0.15*x + 0.05) + 0.004) / (x*(0.15*x + 0.50) + 0.06)) - 0.0667; }
vec2 lens(vec2 p, float k){ float r2 = p.x*p.x + p.y*p.y*0.26; return p * (1.0 + k*r2) / (1.0 + k*1.26); }
void main(){
  // gate weave (sub-pixel, 24 fps cadence)
  float f24 = floor(uTime*24.0);
  vec2 weave = (vec2(h1(vec2(f24, 1.7)), h1(vec2(f24, 9.2))) - 0.5) * 0.9 * uDbg.y / uRes;
  vec2 p = (vUv + weave)*2.0 - 1.0;
  float r2 = p.x*p.x + p.y*p.y*0.26;
  float k = uFx.w, ca = uFx.z;
  vec2 uvG = lens(p, k)*0.5 + 0.5;
  vec2 uvR = lens(p*(1.0 + ca*r2), k)*0.5 + 0.5;
  vec2 uvB = lens(p*(1.0 - ca*r2), k)*0.5 + 0.5;
  vec3 col = vec3(texture(tColor, uvR).r, texture(tColor, uvG).g, texture(tColor, uvB).b);
  vec3 bloom = texture(tBloom, uvG).rgb;
  // anamorphic field softness toward the frame edges + overall diffusion
  col = mix(col, bloom, 0.055 + 0.10*smoothstep(0.35, 1.2, r2));
  // halation: warm glow bleeding from highlights
  float bl = max(bloom.r, max(bloom.g, bloom.b));
  col += vec3(1.0, 0.33, 0.12) * max(bl - 1.0, 0.0) * 0.085;   // (stronger: the red rim film puts round bright edges)
  // horizontal streaks + ghosts
  vec3 st = texture(tStreak, uvG).rgb;
  float sl = dot(st, vec3(0.3, 0.5, 0.2));
  col += mix(st, vec3(0.30, 0.55, 1.0)*sl*1.6, 0.72) * uFx.y;
  vec2 gv = vec2(1.0) - uvG; vec2 gd = (vec2(0.5) - gv);
  vec3 gh = vec3(0.0);
  gh += texture(tGhost, gv + gd*0.35).rgb * vec3(0.9, 0.6, 0.4);
  gh += texture(tGhost, gv + gd*0.9).rgb * vec3(0.4, 0.7, 1.0)*0.7;
  gh += texture(tGhost, gv + gd*1.6).rgb * vec3(0.6, 1.0, 0.7)*0.5;
  gh += texture(tGhost, uvG + (vec2(0.5) - uvG)*0.55).rgb * vec3(1.0, 0.8, 0.5)*0.6;
  col += gh * 0.014;   // ghosts kept faint, independent of the streak strength
  // veiling glare from the sun sitting just outside the frame
  vec2 sd = (vUv - uSunScr.xy) * vec2(2.333, 1.0);
  float veil = exp(-dot(sd, sd)*0.9);
  col += vec3(1.0, 0.80, 0.55) * veil * 0.16 * uSunScr.z;
  col += vec3(0.35, 0.55, 1.0) * exp(-abs(vUv.y - uSunScr.y)*26.0) * exp(-max(vUv.x - uSunScr.x, 0.0)*2.1) * 0.035 * uSunScr.z;

  col += texture(tShaft, uvG).rgb * vec3(1.0, 0.88, 0.70);   // light shafts, warm
  // exposure, highlight desaturation, filmic curve
  col *= uExposure * texture(tExpo, vec2(0.5)).r * (1.0 + (h1(vec2(f24, 4.4)) - 0.5)*0.012*uDbg.z);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l), smoothstep(1.2, 9.0, l)*0.55);
  col = hable(col*1.9) / hable(vec3(11.2));
  // grade: warm print, lifted blacks, split tone
  l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // v3.7: no global sepia any more - the print warms only the mids and highlights, the shadows go cool, the sky keeps its blue
  col *= mix(vec3(0.98, 1.0, 1.03), vec3(1.045, 1.0, 0.91), smoothstep(0.12, 0.70, l));
  col = mix(col, col*vec3(0.90, 0.985, 1.10), (1.0 - smoothstep(0.0, 0.38, l))*0.65);
  col = col*(1.0 - 0.012) + vec3(0.009, 0.010, 0.012);   // only a breath of lift: real blacks
  col = pow(max(col, 0.0), vec3(0.97));
  col = mix(col, col*col*(3.0 - 2.0*col), 0.50);
  { float ls = dot(col, vec3(0.2126, 0.7152, 0.0722)); col = max(mix(vec3(ls), col, 1.10), 0.0); }
  col *= uTint;
  // per-shot punch: an S-curve around the mids, deeper shadows, a little more colour (cuts through the haze of the plain)
  if (uPunch > 0.0) { float lp = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 sc = clamp(col, 0.0, 1.0); sc = sc*sc*(3.0 - 2.0*sc); col = mix(col, sc, 0.45*uPunch);
    col *= mix(1.0 - 0.18*uPunch, 1.0, smoothstep(0.02, 0.45, lp));
    float l3 = dot(col, vec3(0.2126, 0.7152, 0.0722)); col = max(mix(vec3(l3), col, 1.0 + 0.12*uPunch), 0.0); }
  // natural + mechanical vignette
  float vg = 1.0 - uGrade.x*smoothstep(0.20, 1.30, r2);     // light vignette: the edges are mostly softened, only a little darkened
  col *= vg;
  // a touch more contrast: shadows pulled down, mids and highlights untouched
  { float lg = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col *= mix(1.0 - uGrade.y, 1.0, smoothstep(0.0, 0.42, lg));
    col *= 1.0 + 0.06*smoothstep(0.38, 0.85, lg); }   // and the highlights opened up a touch
  // to display space
  col = mix(col*12.92, 1.055*pow(max(col, 0.0), vec3(1.0/2.4)) - 0.055, step(0.0031308, col));
  // film grain: soft clumps + fine speckle, stronger in the mids, per-channel decorrelated
  if (uGrain.w < 0.5) {   // v3: per-pixel speckle + colour noise (reads as digital noise)
    vec2 gp = gl_FragCoord.xy * (820.0/uRes.y) + vec2(h1(vec2(f24, 2.3)), h1(vec2(f24, 7.9)))*931.0;
    float g1 = gn(gp/1.7) - 0.5, g2 = h1(gp) - 0.5;
    float gl2 = dot(col, vec3(0.3, 0.6, 0.1));
    float amp = uFx.x * mix(1.0, 0.45, smoothstep(0.55, 1.0, gl2)) * mix(0.75, 1.0, smoothstep(0.0, 0.25, gl2));
    vec3 gr = vec3(g1*1.5 + g2*0.6);
    gr += (vec3(gn(gp/1.7 + 41.0), gn(gp/1.7 + 87.0), gn(gp/1.7 + 133.0)) - 0.5)*0.55;
    col += gr * amp;
  } else {                // film: grains are a fixed share of the frame (not of the pixel), mostly luminance, densest in the
                          // mid-tones and thinning in shadows and highlights, each frame a fresh pattern
    vec2 gp = gl_FragCoord.xy * (1080.0/uRes.y) / max(uGrain.y, 0.2) + vec2(h1(vec2(f24, 2.3)), h1(vec2(f24, 7.9)))*977.0;
    float a = gn(gp) + gn(gp*1.93 + 17.0)*0.62 + gn(gp*3.71 + 51.0)*0.38;      // three octaves of rounded grains, near-gaussian
    float g = (a - 1.0)*1.35;
    float l = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float resp = 4.0*l*(1.0 - l); resp = mix(0.35, 1.0, resp);                  // the film curve: mids carry the most grain
    vec3 cg = vec3(gn(gp*1.4 + 211.0), gn(gp*1.4 + 307.0), gn(gp*1.4 + 401.0)) - 0.5;
    col += (vec3(g) + cg*uGrain.z) * uGrain.x * resp;
  }
  col *= uFade;
  if (uDbg.x > 0.5) {
    vec3 hd = texture(tColor, vUv).rgb; float m = max(hd.r, max(hd.g, hd.b));
    if (uDbg.x < 1.5) col = texture(tStreak, vUv).rgb * 2.0;
    else if (uDbg.x < 2.5) col = vec3(m/8.0);
    else col = m > 6.0 ? vec3(1.0) : m > 4.0 ? vec3(1.0, 1.0, 0.0) : m > 2.6 ? vec3(1.0, 0.0, 0.0) : vec3(m/2.6*0.5);
  }
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export class Post {
  constructor(renderer) {
    this.r = renderer;
    this.ao = new FSPass(AO_FRAG, { tDepth: { value: null }, uProj: { value: new THREE.Vector4() }, uRes: { value: new THREE.Vector2() }, uFrame: { value: 0 }, uAO: { value: new THREE.Vector2(2.4, 1.15) } });
    this.aoBlur = new FSPass(AO_BLUR, { tAO: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.skyBg = new FSPass(SKYBG_FRAG, {
      ...U, tSkyA: { value: null }, tSkyB: { value: null }, uMix: { value: 1 },
      uCamR: { value: new THREE.Vector3() }, uCamU: { value: new THREE.Vector3() }, uCamF: { value: new THREE.Vector3() }, uCamP: { value: new THREE.Vector3() }, uTan: { value: new THREE.Vector2() },
      uViewA: { value: null }, uViewB: { value: null }, uPosA: { value: null }, uPosB: { value: null }, uWind: { value: new THREE.Vector3() }, uShift: { value: new THREE.Vector2() }, uFlash: { value: new THREE.Vector4() },
    });
    this.skyBg.mesh.renderOrder = -1000;
    this.shaft = new FSPass(SHAFT_FRAG, { tSrc: { value: null }, tDepth: { value: null }, uSun: { value: new THREE.Vector4() } });
    this.shaftK = 3.0; this.shaftTh = 1.0; this.sunV = new THREE.Vector3();
    const cu = this.skyBg.u;
    this.vol = new FSPass(VOL_FRAG, { ...U, tDepth: { value: null }, uProj: { value: new THREE.Vector4() }, uEdge: { value: 0 }, tSunSM: { value: null }, uSunM: { value: new THREE.Matrix4() },
      uVol: { value: new THREE.Vector4(1, 6000, 0, 0) }, uDust: { value: new THREE.Vector4(0.6e-4, 350, 0, 0) }, uCamR: cu.uCamR, uCamU: cu.uCamU, uCamF: cu.uCamF, uCamP: cu.uCamP });
    this.volBlur = new FSPass(VOLBLUR_FRAG, { tVol: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.volK = 1; this.volBreak = 1.4; this.dust = this.vol.u.uDust.value; this.sunLight = null;
    this.comp = new FSPass(COMP_FRAG, { ...U, tScene: { value: null }, tAO: { value: null }, tVol: { value: null }, uVolRes: { value: new THREE.Vector2() }, uVolOn: { value: 0 },
      tDepth: { value: null }, uProj: this.vol.u.uProj, uEdge: { value: 0 }, uCamR: cu.uCamR, uCamU: cu.uCamU, uCamF: cu.uCamF, uCamP: cu.uCamP,
      uHeatA: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uHeatB: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uHeat: { value: new THREE.Vector4(0, 7, 0, 1) } });
    this.heatPx = 7; this.shimmer = 0.9;
    this.dofSet = new THREE.Vector3(30, 140, 11);     // blur px per (1/m) of defocus, focus distance (m), max blur px - at 820 px frame height
    this.edge = { value: 0 }; this.edgeSet = 10.5;      // px of edge softness at 820 px frame height
    this.cocP = new FSPass(COC_FRAG, { tDepth: { value: null }, uProj: this.ao.u.uProj, uRes: { value: new THREE.Vector2() }, uDof: { value: new THREE.Vector3(30, 140, 11) }, uEdge: this.edge });
    this.dof = new FSPass(DOF_FRAG, { tDepth: { value: null }, uProj: this.ao.u.uProj, tColor: { value: null }, tCoc: { value: null }, uRes: { value: new THREE.Vector2() }, uDof: this.cocP.u.uDof, uEdge: this.edge });
    this.down = new FSPass(DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uKaris: { value: 0 } });
    this.up = new FSPass(UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uW: { value: 0.5 } });
    this.bright = new FSPass(BRIGHT_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uTh: { value: new THREE.Vector2(1.9, 14) } });
    this.acc = new FSPass(ACC_FRAG, { tSrc: { value: null }, tPrev: { value: null }, uTexel: { value: new THREE.Vector2() }, uK: { value: 1 } });
    this.hblur = new FSPass(HBLUR_FRAG, { tSrc: { value: null }, tAdd: { value: null }, uTx: { value: 0 }, uUp: { value: 0 } });
    this.mb = new FSPass(MB_FRAG, { tDepth: { value: null }, uProj: this.ao.u.uProj, tColor: { value: null }, uReproj: { value: new THREE.Matrix4() }, uInvVP: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() }, uShutter: { value: 0 }, uMaxPx: { value: 70 }, uObj: { value: new THREE.Vector4() } });
    this.mbScale = 1; this.mbObj = new THREE.Vector4(); this.mbCap = 8;
    this.expo = new FSPass(EXPO_FRAG, { tSrc: { value: null }, tPrev: { value: null }, uK: { value: 0 }, uInit: { value: 1 } });
    this.expRT = [rt(1, 1), rt(1, 1)]; this.expI = 0;
    this.prevVP = null; this.curVP = new THREE.Matrix4(); this.invVP = new THREE.Matrix4();
    this.film = new FSPass(FILM_FRAG, {
      tExpo: { value: null }, tColor: { value: null }, tBloom: { value: null }, tStreak: { value: null }, tGhost: { value: null }, tShaft: { value: null },
      uRes: { value: new THREE.Vector2() }, uTime: U.uTime, uFrame: { value: 0 }, uExposure: { value: 0.60 }, uFade: { value: 1 },
      uDbg: { value: new THREE.Vector4(0, 1, 1, 0) }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uGrain: { value: new THREE.Vector4(0, 1, 0, 0) }, uGrade: { value: new THREE.Vector2(0.18, 0.15) }, uPunch: { value: 0 }, uSunScr: { value: new THREE.Vector3(-0.3, 1.1, 0) }, uFx: { value: new THREE.Vector4(0.036, 0.9, 0.0034, 0.085) },
    });
    this.frame = 0; this.fresh = true;
  }
  // forget everything carried over from the previous frame (call at a cut)
  reset() { this.fresh = true; this.prevVP = null; }
  setSize(w, h, samples = 4) {
    this.dispose();
    this.w = w; this.h = h;
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.type = THREE.UnsignedIntType; depthTexture.minFilter = depthTexture.magFilter = THREE.NearestFilter;
    this.main = rt(w, h, { samples, depthBuffer: true, depthTexture });
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), qw = Math.ceil(w / 4), qh = Math.ceil(h / 4);
    this.aoA = rt(hw, hh); this.aoB = rt(hw, hh); this.volRT = rt(hw, hh, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.volRT2 = rt(hw, hh, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.compRT = rt(w, h); this.dofRT = rt(w, h);
    this.cocRT = rt(Math.ceil(w / 8), Math.ceil(h / 8), { type: THREE.UnsignedByteType });
    this.mips = []; this.ups = [];
    let mw = hw, mh = hh;
    for (let i = 0; i < 6; i++) { this.mips.push(rt(mw, mh)); if (i < 5) this.ups.push(rt(mw, mh)); mw = Math.max(2, Math.ceil(mw / 2)); mh = Math.max(2, Math.ceil(mh / 2)); }
    this.brightRT = rt(qw, qh); this.shaftRT = rt(qw, qh); this.accRT = [rt(qw, qh), rt(qw, qh)]; this.accI = 0;
    this.st = []; this.stUp = [];
    let sw = qw;
    for (let i = 0; i < 5; i++) { sw = Math.max(2, Math.ceil(sw / 2)); this.st.push(rt(sw, qh)); if (i < 4) this.stUp.push(rt(sw, qh)); }
    this.gh = [rt(Math.ceil(qw / 2), Math.ceil(qh / 2)), rt(Math.ceil(qw / 4), Math.ceil(qh / 4))];
    this.all = [this.main, this.aoA, this.aoB, this.volRT, this.volRT2, this.compRT, this.dofRT, this.cocRT, this.brightRT, this.shaftRT, ...this.accRT, ...this.mips, ...this.ups, ...this.st, ...this.stUp, ...this.gh];
    this.fresh = true;
  }
  dispose() { if (this.all) { for (const t of this.all) t.dispose(); if (this.main.depthTexture) this.main.depthTexture.dispose(); } this.all = null; }

  setHeat(segs) {   // [[a, b], [a, b]] world-space hot-air segments behind the nozzles, or null
    const u = this.comp.u;
    if (!segs) { u.uHeat.value.x = 0; return; }
    for (let k = 0; k < 2; k++) { const sgm = segs[Math.min(k, segs.length - 1)]; u.uHeatA.value[k].copy(sgm[0]); u.uHeatB.value[k].copy(sgm[1]); }
    u.uHeat.value.x = 1;
  }
  render(scene, camera, sky, out = null, dt = 0, now = 0) {
    const r = this.r, w = this.w, h = this.h;
    this.frame++;
    const tanY = Math.tan(camera.fov * Math.PI / 360), tanX = tanY * camera.aspect;
    {
      const c = this.skyBg.u, e = camera.matrixWorld.elements, A = sky.A, B = sky.B;
      c.uCamR.value.set(e[0], e[1], e[2]); c.uCamU.value.set(e[4], e[5], e[6]); c.uCamF.value.set(-e[8], -e[9], -e[10]); c.uCamP.value.set(e[12], e[13], e[14]); c.uTan.value.set(tanX, tanY);
      c.tSkyA.value = A.rt.texture; c.tSkyB.value = B.rt.texture; c.uMix.value = sky.mix;
      c.uViewA.value = A.view; c.uViewB.value = B.view; c.uPosA.value = A.pos; c.uPosB.value = B.pos;
      const wv = U.uCloudP.value; c.uWind.value.set(wv.z, 0, wv.w);
      c.uShift.value.set(now - A.time, now - B.time);
    }
    // 1. scene (sky backdrop + geometry, MSAA)
    r.setRenderTarget(this.main); r.setClearColor(0x000000, 1); r.clear(true, true, true);
    r.render(scene, camera);
    const depth = this.main.depthTexture;
    this.ao.u.uProj.value.set(tanX, tanY, camera.near, camera.far);
    // 2. AO (the sample pattern is fixed: rotating it every frame made shaded areas shimmer)
    this.ao.u.tDepth.value = depth; this.ao.u.uRes.value.set(this.aoA.width, this.aoA.height); this.ao.u.uFrame.value = 0;
    this.ao.render(r, this.aoA);
    this.aoBlur.u.tAO.value = this.aoA.texture; this.aoBlur.u.uDir.value.set(1 / this.aoA.width, 0); this.aoBlur.render(r, this.aoB);
    this.aoBlur.u.tAO.value = this.aoB.texture; this.aoBlur.u.uDir.value.set(0, 1 / this.aoA.height); this.aoBlur.render(r, this.aoA);
    // 2b. shadowed in-scattering (light shafts in the dusty air)
    const volOn = this.volK > 0;
    if (volOn) {
      const v = this.vol.u, sl = this.sunLight, sm = sl && sl.shadow.map && sl.shadow.map.depthTexture;
      v.uProj.value.set(tanX, tanY, camera.near, camera.far); v.tDepth.value = depth;
      v.tSunSM.value = sm || null; if (sm) v.uSunM.value.copy(sl.shadow.matrix);
      v.uVol.value.set(this.volK, 4500, sm ? 1 : 0, this.volBreak);
      this.vol.render(r, this.volRT);
      const vb = this.volBlur.u; vb.tVol.value = this.volRT.texture; vb.uDir.value.set(1 / this.volRT.width, 0); this.volBlur.render(r, this.volRT2);
      vb.tVol.value = this.volRT2.texture; vb.uDir.value.set(0, 1 / this.volRT.height); this.volBlur.render(r, this.volRT);
    }
    // 3. apply AO (and the shafts)
    this.comp.u.tScene.value = this.main.texture; this.comp.u.tAO.value = this.aoA.texture;
    this.comp.u.uHeat.value.z = this.shimmer; this.comp.u.uHeat.value.w = h / 820; this.comp.u.uHeat.value.y = this.heatPx;
    this.comp.u.tVol.value = this.volRT.texture; this.comp.u.uVolRes.value.set(this.volRT.width, this.volRT.height); this.comp.u.uVolOn.value = volOn ? (this.volDbg ? 2 : 1) : 0; this.comp.u.tDepth.value = depth;
    this.comp.render(r, this.compRT);
    // 4. depth of field
    const sc = h / 820;
    this.edge.value = this.edgeSet * sc;
    this.cocP.u.uDof.value.set(this.dofSet.x * sc, this.dofSet.y, Math.max(this.dofSet.z, this.edgeSet + 1) * sc);
    this.cocP.u.tDepth.value = depth; this.cocP.u.uRes.value.set(this.cocRT.width, this.cocRT.height); this.cocP.render(r, this.cocRT);
    this.dof.u.tDepth.value = depth; this.dof.u.tColor.value = this.compRT.texture; this.dof.u.tCoc.value = this.cocRT.texture; this.dof.u.uRes.value.set(w, h);
    this.dof.render(r, this.dofRT);
    // 4b. camera motion blur (written back into compRT, which is free again)
    this.curVP.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!this.prevVP) this.prevVP = this.curVP.clone();
    this.mb.u.uReproj.value.multiplyMatrices(this.prevVP, this.invVP.copy(this.curVP).invert()); this.mb.u.uInvVP.value.copy(this.invVP); this.mb.u.uObj.value.copy(this.mbObj);
    this.prevVP.copy(this.curVP);
    this.dtS = dt > 0 ? (this.dtS ? this.dtS + (dt - this.dtS) * 0.06 : dt) : this.dtS; this.mb.u.uShutter.value = dt > 0 ? Math.min(this.mbCap, (1 / 48) / this.dtS * this.mbScale) : 0; this.mb.u.uMaxPx.value = 70 * Math.max(1, sc);
    this.mb.u.tDepth.value = depth; this.mb.u.tColor.value = this.dofRT.texture; this.mb.u.uRes.value.set(w, h);
    this.mb.render(r, this.compRT);
    const lit = this.compRT;
    // 5. bloom chain
    let src = lit;
    for (let i = 0; i < this.mips.length; i++) {
      this.down.u.tSrc.value = src.texture; this.down.u.uTexel.value.set(1 / src.width, 1 / src.height); this.down.u.uKaris.value = i === 0 ? 1 : 0;
      this.down.render(r, this.mips[i]); src = this.mips[i];
    }
    let low = this.mips[this.mips.length - 1];
    for (let i = this.ups.length - 1; i >= 0; i--) {
      this.up.u.tSrc.value = low.texture; this.up.u.tAdd.value = this.mips[i].texture; this.up.u.uTexel.value.set(1 / low.width, 1 / low.height); this.up.u.uW.value = 0.62;
      this.up.render(r, this.ups[i]); low = this.ups[i];
    }
    // 5b. light shafts, only while the sun is in or near the frame
    {
      const sv = this.sunV.copy(U.uSunDir.value).multiplyScalar(5000).add(camera.position).project(camera);
      const fwd = -(camera.matrixWorld.elements[8] * U.uSunDir.value.x + camera.matrixWorld.elements[9] * U.uSunDir.value.y + camera.matrixWorld.elements[10] * U.uSunDir.value.z);
      const near = fwd > 0.15 ? Math.max(0, Math.min(1, (1.9 - Math.max(Math.abs(sv.x), Math.abs(sv.y))) / 0.8)) : 0;
      const k = near * near * this.shaftK;
      this.film.u.tShaft.value = null;
      if (k > 0.001) {
        this.shaft.u.tSrc.value = this.mips[0].texture; this.shaft.u.tDepth.value = depth;
        this.shaft.u.uSun.value.set(sv.x * 0.5 + 0.5, sv.y * 0.5 + 0.5, k * 1.6, this.shaftTh);
        this.shaft.render(r, this.shaftRT); this.film.u.tShaft.value = this.shaftRT.texture;
      } else { r.setRenderTarget(this.shaftRT); r.setClearColor(0x000000, 1); r.clear(true, false, false); this.film.u.tShaft.value = this.shaftRT.texture; }
    }
    // 6. highlights (from the pre-filtered half-res level) -> smoothed over time -> anamorphic streak pyramid + ghost source
    const m0 = this.mips[0];
    this.bright.u.tSrc.value = m0.texture; this.bright.u.uTexel.value.set(1 / m0.width, 1 / m0.height); this.bright.render(r, this.brightRT);
    const accPrev = this.accRT[this.accI], accCur = this.accRT[1 - this.accI]; this.accI = 1 - this.accI;
    this.acc.u.tSrc.value = this.brightRT.texture; this.acc.u.tPrev.value = accPrev.texture; this.acc.u.uTexel.value.set(1 / this.brightRT.width, 1 / this.brightRT.height);
    this.acc.u.uK.value = (this.fresh || dt <= 0) ? 1 : 1 - Math.exp(-dt / 0.14);
    this.acc.render(r, accCur);
    src = accCur;
    for (let i = 0; i < this.st.length; i++) {
      this.hblur.u.tSrc.value = src.texture; this.hblur.u.tAdd.value = src.texture; this.hblur.u.uTx.value = 1 / src.width; this.hblur.u.uUp.value = 0; this.hblur.render(r, this.st[i]); src = this.st[i];
    }
    low = this.st[this.st.length - 1];
    for (let i = this.stUp.length - 1; i >= 0; i--) {
      this.hblur.u.tSrc.value = low.texture; this.hblur.u.tAdd.value = this.st[i].texture; this.hblur.u.uTx.value = 1 / low.width; this.hblur.u.uUp.value = 0.85;
      this.hblur.render(r, this.stUp[i]); low = this.stUp[i];
    }
    this.down.u.uKaris.value = 0;
    this.down.u.tSrc.value = accCur.texture; this.down.u.uTexel.value.set(1 / accCur.width, 1 / accCur.height); this.down.render(r, this.gh[0]);
    this.down.u.tSrc.value = this.gh[0].texture; this.down.u.uTexel.value.set(1 / this.gh[0].width, 1 / this.gh[0].height); this.down.render(r, this.gh[1]);
    // 7. lens + film
    const f = this.film.u;
    // exposure adaptation from the smallest bloom level
    {
      const a = this.expRT[this.expI], b = this.expRT[1 - this.expI];
      this.expo.u.tSrc.value = this.mips[this.mips.length - 1].texture; this.expo.u.tPrev.value = a.texture;
      this.expo.u.uInit.value = this.fresh ? 1 : 0; this.expo.u.uK.value = 1 - Math.exp(-dt * 0.55);
      this.expo.render(r, b); this.expI = 1 - this.expI;
      f.tExpo.value = b.texture;
    }
    f.tColor.value = lit.texture; f.tBloom.value = this.ups[0].texture; f.tStreak.value = low.texture; f.tGhost.value = this.gh[1].texture;
    f.uRes.value.set(w, h); f.uFrame.value = this.frame;
    this.film.render(r, out);
    this.fresh = false;
  }
}
