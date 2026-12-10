import * as THREE from 'three';
import { FSPass, U, W } from './core.js';
import { ATMO, NOISE } from './glsl.js';

// The cloud sea under the station and the two thruster jets punching into it. Raymarched at half resolution against the
// scene depth; outputs premultiplied colour + transmittance (target 0) and the alpha-weighted cloud distance (target 1),
// so depth of field and motion blur treat the clouds as surfaces.
const CLOUD_FRAG = NOISE + ATMO + /* glsl */`
layout(location=1) out vec4 o2;
uniform sampler3D tBase, tDetail; uniform sampler2D tWeather, tDepth;
uniform vec4 uProj;                 // tanX, tanY, near, far
uniform vec3 uCamR, uCamU, uCamF, uCamP;
uniform vec4 uSlab;                 // bottom, top, coverage offset, sigma (1/m)
uniform vec4 uLook;                 // x moon gain, y ambient gain, z city glow under, w warm glow on tops
uniform vec3 uJetN[2];              // nozzle mouths
uniform vec4 uJetP;                 // x length (m), y radius at mouth, z spread, w intensity
uniform vec4 uJets;                 // shared: x thrust, y length scale, z flare
uniform vec4 uFlash;                // lightning inside the cloud: xyz position, w intensity
uniform vec3 uRingL;                // cyan underside light of the station (position)
uniform float uTime; uniform vec2 uWind; uniform vec4 uDbg; uniform float uMistK; uniform float uFrame;
float linZ(float d){ return uProj.z*uProj.w / (uProj.w - d*(uProj.w - uProj.z)); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float remap(float v, float a, float b, float c, float d){ return c + (v - a)/(b - a)*(d - c); }
float hg(float mu, float g){ float d = 1.0 + g*g - 2.0*g*mu; return (1.0 - g*g)/(4.0*3.14159*d*sqrt(d)); }

float _sq(float x){ return x*x; }
float jetHole(vec3 p){
  float h = 1.0;
  for (int k = 0; k < 2; k++) {
    float r = length(p.xz - uJetN[k].xz);
    h = min(h, smoothstep(10.0, 34.0, r + max(p.y - 40.0, 0.0)*0.2));
  }
  return h;
}
float jetSplash(vec3 p){
  float s = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 dx = p.xz - uJetN[k].xz; float r = length(dx);
    float yc = 150.0 + 25.0*uJets.z;
    s += exp(-_sq((r - 34.0)/52.0)) * exp(-_sq((p.y - yc)/(55.0 + 25.0*uJets.z)));
  }
  return s;
}

// ---- afterburner: the hoverbike's plume (Last Autumn on Earth), scaled up to a 20 m nozzle ----
// Emission model ported from glsl-studies vfx_realistic/09 "jet afterburner mach diamonds" (gokayfem, MIT;
// value-noise hashes after David Hoskins "Hash without Sine", MIT): turbulent blue-violet shear layer, white-hot standing
// Mach diamonds with orange tips, thin oblique shock chevrons, orange throat spill.
uniform vec4 uAB;                    // x metres per study-geometry unit, y gain, z time scale, w on
const float AB_KAX = 2.85/2.25, AB_KR = 0.36/0.155;
const float AB_X_EXIT = -0.46, AB_Y_NOZZLE = 0.05, AB_R_EXIT = 0.36, AB_TAU = 6.28318530718;
float abHash(vec3 p3){ p3 = fract(p3*0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y)*p3.z); }
float abNoise(vec3 p){ vec3 i = floor(p), f = fract(p), u = f*f*(3.0 - 2.0*f);
  float a = mix(abHash(i), abHash(i + vec3(1,0,0)), u.x), b = mix(abHash(i + vec3(0,1,0)), abHash(i + vec3(1,1,0)), u.x);
  float c = mix(abHash(i + vec3(0,0,1)), abHash(i + vec3(1,0,1)), u.x), d = mix(abHash(i + vec3(0,1,1)), abHash(i + vec3(1,1,1)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z); }
float abFbm(vec3 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; ++i) { v += a*abNoise(p); p = p*2.04 + vec3(13.7, 29.3, 7.1); a *= 0.48; } return v; }
vec3 abJet(vec3 p, float t, float iris, float fp){   // fp: pixel footprint in study units (fine detail fades / widens below it)
  float dx = p.x - (AB_X_EXIT - 0.05); if (dx < 0.0 || dx > 2.85) return vec3(0.0);
  vec2 pyz = vec2(p.y - AB_Y_NOZZLE, p.z); float r = length(pyz), ang = atan(pyz.y, pyz.x + 1e-6);
  float throttle = mix(0.95, 1.16, iris)*(1.0 + 0.022*sin(t*15.0) + 0.015*sin(t*29.0 + 1.2));
  float cellLen = 0.44*mix(1.0, 1.06, iris)*(1.0 + 0.03*sin(t*AB_TAU/3.0));
  float phase = dx/cellLen + 0.025*dx*dx, cellIdx = floor(phase), u = fract(phase);
  float rExit = AB_R_EXIT*(0.94 + 0.04*iris);
  float rJet = rExit*mix(1.0, 0.84, clamp(dx/2.6, 0.0, 1.0))*(1.0 + 0.025*sin(u*AB_TAU)*exp(-dx*0.5));
  float rShear = rJet*(1.04 + 0.22*pow(clamp(dx/2.4, 0.0, 1.0), 1.05)); if (r > rShear*1.45) return vec3(0.0);
  float nLow = abFbm(vec3(p.x*2.2 - t*9.5, pyz.x*5.2, pyz.y*5.2));
  float nHigh = abFbm(vec3(p.x*5.4 - t*19.0, pyz.x*11.5 + (nLow - 0.5)*1.8, pyz.y*11.5 + (nLow - 0.5)*1.8));
  nHigh = mix(nHigh, 0.5, smoothstep(0.03, 0.09, fp));
  float turb = nLow*0.58 + nHigh*0.42, edgeWarp = (turb - 0.48)*0.20*smoothstep(0.0, 0.45, dx);
  float slip = 0.5 + 0.5*sin(ang*16.0 + nLow*2.6);
  float entryFade = smoothstep(0.0, 0.05, dx), env = entryFade*exp(-pow(max(dx - 0.30, 0.0)/(2.25*mix(1.0, 1.10, iris)), 1.95));
  float cellFade = exp(-cellIdx*0.22)*smoothstep(5.3, 4.0, cellIdx), flick = 0.94 + 0.06*sin(t*33.0 + cellIdx*2.3)*cos(t*21.0 - cellIdx*1.7);
  float du = u - 0.50, axS = du < 0.0 ? 0.135 : 0.215, radCore = mix(0.115, 0.082, clamp(cellIdx/4.2, 0.0, 1.0));
  float dD = abs(du)/axS + r/(radCore*(1.0 + 0.07*(nHigh - 0.5)));
  float core = exp(-pow(dD*1.65, 2.3))*cellFade*flick, dw = max(0.042, fp*0.8/cellLen), disk = exp(-_sq(du/dw) - _sq(r/(radCore*0.48)))*cellFade*flick*(0.042/dw);
  float dTip = abs(u - 0.535)/0.155 + r/(radCore*0.92), tip = exp(-pow(dTip*1.25, 1.9))*cellFade*(0.88 + 0.28*smoothstep(0.0, 2.5, cellIdx));
  float rCone = mix(radCore*0.45, rJet*0.86, clamp(abs(du)*2.15, 0.0, 1.0));
  float cw0 = 0.015 + 0.005*cellIdx, cw = max(cw0, fp*0.8);
  float cone = exp(-_sq((r - rCone)/cw))*smoothstep(rJet*0.96, rJet*0.52, r)*cellFade*entryFade*(cw0/cw);
  float rN = r/max(rShear + edgeWarp, 0.05);
  float shear = (exp(-_sq((rN - 0.78)/0.28))*0.92 + exp(-pow(rN, 2.4))*0.28)*(0.42 + 0.88*smoothstep(0.26, 0.80, turb))*env;
  shear *= mix(0.76 + 0.36*slip, 1.0, clamp(dx/1.4, 0.0, 1.0));
  float streams = exp(-pow(r/(rJet*0.78), 2.6))*(0.45 + 0.55*slip)*env*0.42;
  float spill = exp(-dx*6.5)*exp(-pow(r/(rExit*0.88), 2.8))*smoothstep(-0.04, 0.03, dx);
  vec3 cBlue = vec3(0.12, 0.44, 1.00), cViolet = vec3(0.52, 0.18, 0.98), cCyan = vec3(0.48, 0.80, 1.00), cWhite = vec3(1.00, 0.97, 0.92), cOrange = vec3(1.00, 0.48, 0.07);
  vec3 shearCol = mix(cBlue, cViolet, clamp(smoothstep(0.25, 1.75, dx)*0.68 + 0.32*smoothstep(0.60, 1.10, rN), 0.0, 1.0));
  vec3 e = shearCol*shear*0.92 + mix(cBlue, cCyan, 0.5)*streams*0.48 + mix(cCyan, cViolet, 0.25)*cone*1.45 + cWhite*(core*3.2 + disk*3.8) + cOrange*tip*2.5 + cOrange*spill*2.1;
  return e*throttle;
}
float density(vec3 p, bool detail, out float hN){
  hN = (p.y - uSlab.x)/(uSlab.y - uSlab.x);
  if (hN <= 0.0 || hN >= 1.0) return 0.0;
  vec2 wq = p.xz + uWind*uTime;
  vec4 w = texture(tWeather, wq/26000.0 + vec2(0.13, 0.71));
  vec4 w2 = texture(tWeather, wq/7400.0 + vec2(0.37, 0.11));
  float cov = clamp(0.62 + 0.9*(w.r - 0.5) + 0.45*(w2.r - 0.5) + uSlab.z, 0.0, 1.0);
  cov = max(cov, 0.60*exp(-dot(p.xz, p.xz)/(5200.0*5200.0)));   // never a hole in the deck under the station
  { vec2 g = (p.xz - vec2(-500.0, -650.0))*vec2(1.0, 0.7); cov -= 0.9*exp(-dot(g, g)/(320.0*320.0)); }   // one gap lower left of the hero view: the city below shows through
  float tN = texture(tBase, vec3(wq/4600.0, 0.37)).g;
  float topY = mix(-60.0, 150.0, clamp(w2.g*0.45 + tN*0.75 - 0.1, 0.0, 1.0));
  // towers: cumulus heads that break the line of the deck, so the horizon never reads as a cut plane
  float tw = texture(tBase, vec3(wq/2300.0, 0.61)).g;
  topY += 150.0*smoothstep(0.55, 0.92, tw) + 60.0*(texture(tBase, vec3(wq/900.0, 0.13)).g - 0.5);
  // banks rising toward the camera positions of the trailer (world-fixed, the deck drifts through them)
  topY += 90.0*exp(-dot(p.xz - vec2(420.0, 760.0), p.xz - vec2(420.0, 760.0))/(380.0*380.0));
  topY += 80.0*exp(-dot(p.xz - vec2(-700.0, 420.0), p.xz - vec2(-700.0, 420.0))/(420.0*420.0));
  topY += 60.0*exp(-dot(p.xz - vec2(900.0, -600.0), p.xz - vec2(900.0, -600.0))/(600.0*600.0));
  topY += 40.0*exp(-dot(p.xz, p.xz)/(420.0*420.0));
  // soft ceiling: the highest heads round off well under the top of the marched slab (never a flat cut)
  float farK = smoothstep(3000.0, 7000.0, length(p.xz));
  topY += 230.0*farK*smoothstep(0.62, 0.92, texture(tBase, vec3(wq/7800.0, 0.83)).g);   // rare tall cumulus far out: breaks the horizon line
  // the station floats ABOVE the deck (as in the reference): low ceiling round it, rising to the far heads
  float ceil0 = mix(185.0, 235.0, smoothstep(2200.0, 4200.0, length(p.xz)));
  topY = -36.0*log(exp(-topY/36.0) + exp(-mix(ceil0, 285.0, farK)/36.0));
  vec3 q = vec3(wq.x, p.y*1.3, wq.y);
  float n = texture(tBase, q/1150.0).r*0.55 + texture(tBase, q/640.0 + 0.21).g*0.45;
  // the deck is solid low down; toward its top only the swellings of the noise survive, as billows
  float thr = mix(0.12, 1.0, smoothstep(topY - 220.0, topY, p.y)) + (0.62 - cov)*0.9;
  float d = (n - thr)*4.5;
  d -= max(p.y - topY, 0.0)*0.03;   // nothing grows above the heads (high coverage used to lower the threshold and fill up to the slab ceiling)
  d *= smoothstep(0.0, 0.10, hN);
  d *= jetHole(p);
  float sp = jetSplash(p);
  if (sp > 0.01) d = max(d, sp*(texture(tBase, vec3(p.x, p.y - uTime*28.0, p.z)/170.0).g*1.6 - 0.35));
  if (d <= 0.0) return 0.0;
  if (detail) {
    vec3 dq = q/300.0 + vec3(0.0, uTime*0.006, 0.0);
    float det = texture(tDetail, dq).r*0.55 + texture(tDetail, dq*2.6).g*0.30 + texture(tDetail, dq*7.1).b*0.15;
    det = mix(det, 1.0 - det, smoothstep(0.3, 0.8, hN));     // wispy bellies, billowy tops
    d -= det*0.38;
  }
  return clamp(d, 0.0, 1.0);
}
// light reaching a point of the cloud from the two jets (line lights inside the cloud, scattered on the way)
vec3 jetLight(vec3 p){
  float I = uJetP.w*uJets.x*(1.0 + 0.35*uJets.z);
  float sum = 0.0;
  for (int k = 0; k < 2; k++) {
    vec3 n = uJetN[k];
    float yEnd = n.y - uJetP.x*uJets.y*0.8;
    float dy = max(p.y - n.y, 0.0) + max(yEnd - p.y, 0.0);
    float r = length(p.xz - n.xz);
    float dd = r*r + dy*dy*1.4;
    sum += 4.2/(1.0 + dd/(55.0*55.0)) + 0.08*exp(-sqrt(dd)/140.0);   // concentrated round the columns, as in the reference
  }
  return vec3(0.30, 0.56, 1.0)*I*sum*5.2;   // cyan-blue, the reference's colour, and stronger near the impact
}
void main(){
  vec2 n = vUv*2.0 - 1.0;
  vec3 wd = uCamR*(n.x*uProj.x) + uCamU*(n.y*uProj.y) + uCamF;     // ray per metre of view depth
  float wl = length(wd); vec3 dir = wd/wl;
  float d0 = texture(tDepth, vUv).r;
  float tScene = d0 >= 0.999999 ? 1e9 : linZ(d0)*wl;
  float pixA = 2.0*uProj.y*abs(dFdy(vUv.y));   // radians per (half-res) pixel
  float j = fract(ign(gl_FragCoord.xy) + uFrame*0.61803398875);   // a new jitter every frame, averaged out by the temporal pass
  // ---- jets: emission along two flaring columns ----
  vec3 jAcc = vec3(0.0); float jT = 0.0, jW = 0.0;
  for (int k = 0; k < 2; k++) {
    vec3 N = uJetN[k];
    float L = uJetP.x*uJets.y, Rb = uJetP.y + L*uJetP.z + 14.0;
    vec2 oc = uCamP.xz - N.xz; float a = dot(dir.xz, dir.xz), b = dot(oc, dir.xz), c = dot(oc, oc) - Rb*Rb;
    float dsc = b*b - a*c;
    if (dsc <= 0.0 || a < 1e-8) continue;
    float sq = sqrt(dsc), ta = (-b - sq)/a, tb = (-b + sq)/a;
    // clip to the height range of the jet
    float y0 = N.y + 4.0, y1 = N.y - L - 40.0;
    if (abs(dir.y) > 1e-5) { float t0 = (y0 - uCamP.y)/dir.y, t1 = (y1 - uCamP.y)/dir.y; ta = max(ta, min(t0, t1)); tb = min(tb, max(t0, t1)); }
    else if (uCamP.y > y0 || uCamP.y < y1) continue;
    ta = max(ta, 0.0); tb = min(tb, tScene);
    if (tb <= ta) continue;
    const int NJ = 28; float ds = (tb - ta)/float(NJ);
    for (int i = 0; i < NJ; i++) {
      float t = ta + (float(i) + j)*ds; vec3 p = uCamP + dir*t;
      float s = N.y - p.y;                                  // metres below the mouth
      if (s < 0.0) continue;
      float rad = uJetP.y + s*uJetP.z;
      vec2 dxz = p.xz - N.xz; float r = length(dxz);
      vec3 tq = vec3(dxz.x/38.0, (p.y + uTime*210.0)/70.0, dxz.y/38.0);
      float tn = texture(tDetail, tq).r*0.6 + texture(tDetail, tq*2.3 + 0.3).g*0.4;
      float rr = r/(rad*(0.75 + 0.55*tn));
      float core = exp(-_sq(r/(rad*0.62))) * (0.82 + 0.18*cos(s*0.09 - uTime*3.0)) * exp(-s/(L*0.6));
      float sheath = exp(-rr*rr*1.6) * (0.45 + 1.2*tn);
      float fade = smoothstep(0.0, 10.0, s) * (1.0 - smoothstep(L*0.55, L*1.05, s));
      float flare = 1.0 + 0.35*uJets.z;
      vec3 e = (vec3(1.0, 0.98, 0.96)*core*4.0 + vec3(0.42, 0.66, 1.0)*sheath*2.2) * fade * uJetP.w*uJets.x*flare*0.044;
      e *= mix(uAB.w > 0.5 ? 0.12 : 1.0, 1.0, smoothstep(150.0, 300.0, s));
      // where the column enters the cloud it lights it from inside and is swallowed by it
      float hN; float cd = density(p, false, hN);
      e *= exp(-cd*3.0);
      jAcc += e*ds; float ew = (e.r + e.g + e.b)*ds; jT += t*ew; jW += ew;
    }
  }
  // ---- afterburner plumes right under the nozzles ----
  if (uAB.w > 0.5) for (int k = 0; k < 2; k++) {
    vec3 N = uJetN[k]; float S = uAB.x;
    float RB = 0.30*S, LB = 2.45*S;
    vec2 oc = uCamP.xz - N.xz; float a = dot(dir.xz, dir.xz), b = dot(oc, dir.xz), c = dot(oc, oc) - RB*RB;
    float ta = -1e9, tb = 1e9;
    if (a > 1e-8) { float h = b*b - a*c; if (h <= 0.0) continue; h = sqrt(h); ta = (-b - h)/a; tb = (-b + h)/a; }
    else if (c > 0.0) continue;
    if (abs(dir.y) > 1e-6) { float y0 = (N.y - uCamP.y)/dir.y, y1 = (N.y - LB - uCamP.y)/dir.y; ta = max(ta, min(y0, y1)); tb = min(tb, max(y0, y1)); }
    ta = max(ta, 0.0); tb = min(tb, tScene);
    if (tb <= ta) continue;
    const int NA = 36; float ds = (tb - ta)/float(NA); vec3 ea = vec3(0.0);
    float tt = uTime*uAB.z, iris = 0.5 + 0.5*uJets.z;
    for (int i = 0; i < NA; i++) {
      float t = ta + (float(i) + j)*ds; vec3 p = uCamP + dir*t;
      vec3 l = (p - N)/S;                                     // geometry units, axis down
      vec3 e = abJet(vec3(AB_X_EXIT - 0.05 + (-l.y)*AB_KAX, AB_Y_NOZZLE + l.x*AB_KR, l.z*AB_KR), tt, iris, t*pixA/S*AB_KR);
      if (e.r + e.g + e.b <= 0.0) continue;
      float hN; float cd = density(p, false, hN);
      e *= exp(-cd*3.0);
      ea += e; float ew = (e.r + e.g + e.b); jT += t*ew*ds; jW += ew*ds;
    }
    jAcc += ea*(ds/S)*AB_KR*uAB.y*uJets.x;
  }
  // the mist over the cloud tops, lit by the jets (single scattering, marched through a sphere round the impact)
  {
    vec3 C = vec3(0.0, 240.0, 0.0); float R = 680.0;
    vec3 oc = uCamP - C; float b = dot(oc, dir), c = dot(oc, oc) - R*R, h = b*b - c;
    if (h > 0.0) {
      float sq = sqrt(h), ta = max(-b - sq, 0.0), tb = min(-b + sq, tScene);
      if (tb > ta) {
        const int NM = 24; float ds = (tb - ta)/float(NM); vec3 ma = vec3(0.0);
        for (int i = 0; i < NM; i++) {
          float t = ta + (float(i) + j)*ds; vec3 p = uCamP + dir*t;
          float fd = uFogP.x*exp(-uFogP.y*(p.y - uFogP.z)) + uFogP.w;
          fd += 7.0e-4*exp(-_sq((p.y - 250.0)/95.0))*exp(-dot(p.xz, p.xz)/(330.0*330.0));   // a lit haze hanging round the underside (the reference's blue glow)
          float hq; float cd = density(p, false, hq);
          ma += jetLight(p)*fd*exp(-cd*2.0)*ds;
          float ew = (ma.r + ma.g + ma.b);
        }
        jAcc += ma*uMistK*0.6; jT += (ta + tb)*0.5*(ma.r + ma.g + ma.b)*0.5; jW += (ma.r + ma.g + ma.b)*0.5;
      }
    }
  }
  float tJet = jW > 1e-5 ? jT/jW : 1e9;
  // ---- clouds ----
  vec3 acc = vec3(0.0); float T = 1.0, tW = 0.0, aW = 0.0, Tj = 1.0;
  float yb = uSlab.x, yt = uSlab.y - 40.0;   // the highest heads stay under this
  float t0, t1;
  if (abs(dir.y) < 1e-5) { t0 = 0.0; t1 = (uCamP.y > yb && uCamP.y < yt) ? 30000.0 : -1.0; }
  else { float ta = (yt - uCamP.y)/dir.y, tb = (yb - uCamP.y)/dir.y; t0 = max(min(ta, tb), 0.0); t1 = max(ta, tb); }
  t1 = min(min(t1, tScene), 42000.0);
  if (t1 > t0) {
    float muS = dot(dir, uSunDir);
    float ph = mix(hg(muS, 0.55), hg(muS, -0.25), 0.45)*4.0*3.14159;
    vec2 hh = normalize(dir.xz + 1e-5);
    float ga = max(dot(hh, normalize(uGlowDir.xz)), 0.0);
    vec3 moon = uSunCol*0.075*uLook.x;
    vec3 warm = (vec3(0.05, 0.02, 0.008)*pow(ga, 5.0) + vec3(0.07, 0.020, 0.004)*pow(max(dot(hh, normalize(vec2(0.52, -0.85))), 0.0), 160.0))*uLook.w;   // the deck catches the blaze on the right
    float t = t0 + j*max(10.0, t0*0.006);
    vec3 Lsum = vec3(0.0); float Ln = 0.0;
    for (int i = 0; i < 190; i++) {
      if (t > t1 || T < 0.012) break;
      float ds = max(9.0, t*mix(0.012, 0.03, smoothstep(2000.0, 9000.0, t)));
      vec3 p = uCamP + dir*t;
      float hN; float dn = density(p, true, hN);
      if (dn > 0.003) {
        float sig = dn*uSlab.w;
        // light toward the planet/moon: three taps
        float hq, od = density(p + uSunDir*22.0, false, hq)*22.0 + density(p + uSunDir*70.0, false, hq)*48.0 + density(p + uSunDir*170.0, false, hq)*100.0;
        od *= uSlab.w;
        float ms = exp(-od) + 0.30*exp(-od*0.25) + 0.08*exp(-od*0.08);
        float odU = (density(p + vec3(0.0, 35.0, 0.0), false, hq)*35.0 + density(p + vec3(0.0, 110.0, 0.0), false, hq)*75.0)*uSlab.w;
        float sky = 0.12 + 0.88*exp(-odU*0.55);
        vec3 L = moon*ms*ph;
        L += (vec3(0.0045, 0.0068, 0.0125)*sky + vec3(0.016, 0.008, 0.0032)*uLook.z*(1.0 - hN)*(1.0 - hN))*uLook.y;
        L += warm*sky;
        L += jetLight(p);
        { vec3 rd = p - uRingL; float rr = dot(rd, rd); L += vec3(0.10, 0.60, 0.75)*1800.0/(rr + 9000.0)*hN; }
        if (uFlash.w > 0.0) { vec3 fd = p - uFlash.xyz; float fr = length(fd); L += vec3(0.75, 0.80, 1.0)*uFlash.w*exp(-fr/420.0)/(1.0 + fr*fr/(260.0*260.0)); }
        float Ts = exp(-sig*ds);
        vec3 S = L*sig;
        float aT = T;
        acc += T*(S - S*Ts)/sig;
        T *= Ts;
        float da = aT - T; tW += t*da; aW += da; Lsum += L*da; Ln += da;
        if (t < tJet) Tj = T;
      } else ds *= 2.2;
      t += ds;
    }
    if (t < t1 && T > 0.012) {
      // the rest of the deck, too far to march: haze under a bumpy top at the height of the real cloud tops
      // (filling up to the slab ceiling drew a ruler-straight edge at the horizon)
      float tf0 = t, tf1 = t1;
      if (abs(dir.y) > 1e-5) {
        float yf = 170.0, te = (yf - uCamP.y)/dir.y;
        vec2 xz = (uCamP + dir*max(te, t)).xz + uWind*uTime;
        yf += 150.0*(texture(tBase, vec3(xz/5200.0, 0.61)).g - 0.45) + 60.0*(texture(tBase, vec3(xz/1700.0, 0.29)).g - 0.5);
        te = (yf - uCamP.y)/dir.y;
        if (dir.y < 0.0) tf0 = max(t, te); else tf1 = min(t1, te);
      } else if (uCamP.y > 170.0) tf1 = tf0;
      if (tf1 > tf0) {
        vec3 Lf = Ln > 1e-3 ? Lsum/Ln : vec3(0.006, 0.009, 0.016);
        float cov = 1.0 - exp(-(tf1 - tf0)*2.5e-4);
        vec3 far = mix(Lf*0.9, atmoHaze(dir), 1.0 - exp(-tf0*3.4e-5));
        acc += T*cov*far; tW += tf0*T*cov; aW += T*cov; T *= 1.0 - cov;
      }
    }
  }
  float tc = aW > 1e-4 ? tW/aW : 1e9;
  // aerial perspective over the cloud sea
  if (aW > 1e-4) { float fT = exp(-tc*3.4e-5); acc = acc*fT + atmoHaze(dir)*(1.0 - fT)*(1.0 - T); }
  vec3 col = acc + jAcc*(tJet < tc ? 1.0 : Tj);
  if (uDbg.x > 2.5) col = vec3(isnan(T) || isinf(T) ? 1.0 : 0.0, isnan(acc.r) || isinf(acc.r) ? 1.0 : 0.0, isnan(jAcc.r) || isinf(jAcc.r) ? 1.0 : 0.0)*0.5 + vec3(0.0, 0.0, 0.1);
  else if (uDbg.x > 0.5) col = uDbg.x < 1.5 ? vec3(1.0 - T) : vec3(fract(tc/1000.0), fract(tc/10000.0), 0.0);
  o = vec4(col, uDbg.x > 0.5 ? 0.0 : T);
  vec3 jc = jAcc*(tJet < tc ? 1.0 : Tj);
  float jShare = clamp(dot(jc, vec3(0.3, 0.5, 0.2))/(dot(col, vec3(0.3, 0.5, 0.2)) + 1e-4), 0.0, 1.0);
  o2 = vec4(min(tc, 1e8)/wl, 1.0 - T, min(tJet, 1e8)/wl, jShare);
}`;


// temporal accumulation at half resolution: reproject last frame's result through the cloud (or jet) distance, clamp it
// to this frame's 3x3 neighbourhood and blend. Removes the march noise without blurring; the hot plumes keep less history.
const CTAA_FRAG = /* glsl */`
layout(location=1) out vec4 o2;
uniform sampler2D tC, tZ, tHC; uniform mat4 uPrevVP; uniform vec4 uProj; uniform vec3 uCamR, uCamU, uCamF, uCamP; uniform vec2 uTex; uniform float uK;
void main(){
  vec4 c = texture(tC, vUv); vec4 z = texture(tZ, vUv);
  vec4 mn = c, mx = c, m1 = vec4(0.0), m2 = vec4(0.0);
  for (int i = -1; i <= 1; i++) for (int k = -1; k <= 1; k++) {
    vec4 s = texture(tC, vUv + vec2(float(i), float(k))*uTex); mn = min(mn, s); mx = max(mx, s); m1 += s; m2 += s*s; }
  m1 /= 9.0; vec4 sd = sqrt(max(m2/9.0 - m1*m1, 0.0));
  mn = max(mn, m1 - 1.25*sd); mx = min(mx, m1 + 1.25*sd);
  vec2 n = vUv*2.0 - 1.0; vec3 wd = uCamR*(n.x*uProj.x) + uCamU*(n.y*uProj.y) + uCamF; float wl = length(wd);
  float d = min((z.w > 0.5 ? z.z : z.x)*wl, 60000.0);
  vec3 P = uCamP + wd/wl*d;
  vec4 cp = uPrevVP*vec4(P, 1.0);
  vec2 puv = cp.xy/cp.w*0.5 + 0.5;
  float k = uK*(1.0 - 0.55*z.w);
  if (cp.w <= 0.0 || puv.x < 0.0 || puv.y < 0.0 || puv.x > 1.0 || puv.y > 1.0) k = 0.0;
  vec4 h = texture(tHC, puv);
  if (any(isnan(h)) || any(isinf(h))) k = 0.0;
  h = clamp(h, mn, mx);
  o = mix(c, h, k); o2 = z;
}`;

const CBLUR_FRAG = /* glsl */`
layout(location=1) out vec4 o2;
uniform sampler2D tC, tZ; uniform vec2 uDir;
void main(){
  vec4 c = texture(tC, vUv); vec4 z = texture(tZ, vUv);
  float z0 = min(z.x, 1e6), ws = 1.0; vec4 acc = c; float zacc = z.y;
  for (int i = -3; i <= 3; i++) { if (i == 0) continue;
    vec2 uv = vUv + uDir*float(i);
    vec4 s = texture(tC, uv); vec4 zs = texture(tZ, uv);
    float w = exp(-0.55*float(i*i)) / (1.0 + abs(min(zs.x, 1e6) - z0)/(0.05*z0 + 4.0)*6.0);
    acc += s*w; zacc += zs.y*w; ws += w; }
  o = acc/ws; o2 = vec4(z.x, zacc/ws, z.z, 1.0);
}`;

export class Clouds {
  constructor(noise) {
    this.pass = new FSPass(CLOUD_FRAG, {
      ...U, tBase: { value: noise.base.texture }, tDetail: { value: noise.detail.texture }, tWeather: { value: noise.weather.texture }, tDepth: { value: null },
      uProj: { value: new THREE.Vector4() }, uCamR: { value: new THREE.Vector3() }, uCamU: { value: new THREE.Vector3() }, uCamF: { value: new THREE.Vector3() }, uCamP: { value: new THREE.Vector3() },
      uSlab: { value: new THREE.Vector4(W.slab[0], W.slab[1], 0.0, 0.030) },
      uLook: { value: new THREE.Vector4(0.75, 0.8, 1, 1) },
      uJetN: { value: [new THREE.Vector3(), new THREE.Vector3()] },
      uJetP: { value: new THREE.Vector4(300, 16.0, 0.09, 1.0) },
      uAB: { value: new THREE.Vector4(126.0, 6.0, 1.0, 1.0) },
      uFlash: { value: new THREE.Vector4() },
      uRingL: { value: new THREE.Vector3(0, W.Y0 - 150, 0) },
      uWind: { value: new THREE.Vector2(6.0, -2.5) },
      uDbg: { value: new THREE.Vector4() }, uMistK: { value: 1 }, uFrame: { value: 0 },
    });
    this.taa = new FSPass(CTAA_FRAG, { tC: { value: null }, tZ: { value: null }, tHC: { value: null }, uPrevVP: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Vector4() },
      uCamR: { value: new THREE.Vector3() }, uCamU: { value: new THREE.Vector3() }, uCamF: { value: new THREE.Vector3() }, uCamP: { value: new THREE.Vector3() }, uTex: { value: new THREE.Vector2() }, uK: { value: 0.88 } });
    this.fresh = true; this.hi = 0; this.frameN = 0; this.taaK = 0.88;
    this.blur = new FSPass(CBLUR_FRAG, { tC: { value: null }, tZ: { value: null }, uDir: { value: new THREE.Vector2() } });
  }
  setSize(w, h) {
    if (this.a) { this.a.dispose(); this.b.dispose(); this.h[0].dispose(); this.h[1].dispose(); }
    const o = { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, count: 2 };
    const k = this.full ? 1 : 2;   // offline render: clouds at full resolution
    const mk = () => new THREE.WebGLRenderTarget(Math.ceil(w / k), Math.ceil(h / k), { format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: false, ...o });
    this.a = mk(); this.b = mk(); this.h = [mk(), mk()]; this.fresh = true;
  }
  render(r, camera, depth, cu) {
    const u = this.pass.u;
    const tanY = Math.tan(camera.fov * Math.PI / 360);
    u.uProj.value.set(tanY * camera.aspect, tanY, camera.near, camera.far);
    u.uCamR.value.copy(cu.uCamR.value); u.uCamU.value.copy(cu.uCamU.value); u.uCamF.value.copy(cu.uCamF.value); u.uCamP.value.copy(cu.uCamP.value);
    u.tDepth.value = depth;
    // drawn in strips: shorter draws (no watchdog / long stalls on slow GPUs)
    const W2 = this.a.width, H2 = this.a.height, NS = this.strips || 4;
    r.setRenderTarget(this.a); r.setScissorTest(true);
    for (let k = 0; k < NS; k++) { const y0 = Math.floor(k * H2 / NS), y1 = Math.floor((k + 1) * H2 / NS); this.a.scissor.set(0, y0, W2, y1 - y0); this.a.scissorTest = true; r.setRenderTarget(this.a); this.pass.render(r, this.a); }
    this.a.scissorTest = false; r.setScissorTest(false); this.a.scissor.set(0, 0, W2, H2);
    // temporal accumulation into the history buffer, then the light depth-aware blur
    const ta = this.taa.u, H = this.h[this.hi], Hp = this.h[1 - this.hi];
    ta.tC.value = this.a.textures[0]; ta.tZ.value = this.a.textures[1]; ta.tHC.value = Hp.textures[0];
    ta.uProj.value.copy(u.uProj.value); ta.uCamR.value.copy(u.uCamR.value); ta.uCamU.value.copy(u.uCamU.value); ta.uCamF.value.copy(u.uCamF.value); ta.uCamP.value.copy(u.uCamP.value);
    ta.uTex.value.set(1 / this.a.width, 1 / this.a.height); ta.uK.value = this.fresh ? 0 : this.taaK;
    this.taa.render(r, H);
    ta.uPrevVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.hi = 1 - this.hi; this.fresh = false; u.uFrame.value = (++this.frameN) % 4096;
    const b = this.blur.u;
    b.tC.value = H.textures[0]; b.tZ.value = H.textures[1]; b.uDir.value.set(1 / this.a.width, 0); this.blur.render(r, this.b);
    b.tC.value = this.b.textures[0]; b.tZ.value = this.b.textures[1]; b.uDir.value.set(0, 1 / this.a.height); this.blur.render(r, this.a);
    return this.a;
  }
}
