// Shared GLSL: hash/value noise, the night atmosphere (haze) and the sky dome (stars, Milky Way, the planet, the city
// under the clouds). The atmosphere is used by every material, the clouds and the environment map.

export const NOISE = /* glsl */`
float hash11(float p){ p = fract(p*0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x+q.y)*q.z); }
float hash31(vec3 p){ p = fract(p*0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x+p.y)*p.z); }
float vnoise2(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,1)), f.x), f.y);
}
float vnoise3(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash31(i), hash31(i+vec3(1,0,0)), f.x), mix(hash31(i+vec3(0,1,0)), hash31(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash31(i+vec3(0,0,1)), hash31(i+vec3(1,0,1)), f.x), mix(hash31(i+vec3(0,1,1)), hash31(i+vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm2(vec2 p){ float a = 0.5, s = 0.0; for(int i=0;i<4;i++){ s += a*vnoise2(p); p = p*2.03 + 17.1; a *= 0.5; } return s/0.9375; }
float fbm3(vec3 p){ float a = 0.5, s = 0.0; for(int i=0;i<4;i++){ s += a*vnoise3(p); p = p*2.03 + 11.3; a *= 0.5; } return s/0.9375; }
`;

// Night air: blue-black, warmed only toward the glow on the right horizon.
export const ATMO = /* glsl */`
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uGlowDir;
uniform vec4 uGlow;
uniform vec4 uFogP;    // x density @ ref height, y falloff, z ref height, w uniform density

vec3 atmoHaze(vec3 d){
  vec2 h = normalize(d.xz + vec2(1e-5));
  float ga = max(dot(h, normalize(uGlowDir.xz)), 0.0);
  float pa = max(dot(h, normalize(uSunDir.xz)), 0.0);
  vec3 c = vec3(0.018, 0.031, 0.044);                            // teal-blue night haze (the reference's colour)
  c += vec3(0.030, 0.056, 0.085) * pa*pa;                        // the side the planet light comes from
  float hz = exp(-abs(d.y)*22.0);
  c += vec3(0.58, 0.19, 0.03) * pow(ga, 6.0) * uGlow.x * hz;          // warm toward the glow, only along the horizon
  c += vec3(0.022, 0.014, 0.010) * ga*ga * uGlow.x * hz;
  return c;
}
vec3 atmoApply(vec3 col, vec3 wp, vec3 cam){
  vec3 v = wp - cam; float dist = length(v); vec3 d = v / max(dist, 1e-3);
  float b = uFogP.y, dy = v.y;
  float k = abs(dy) > 0.01 ? (1.0 - exp(-b*dy)) / (b*dy) : 1.0;
  float od = uFogP.x * exp(-b*(cam.y - uFogP.z)) * k * dist + uFogP.w * dist;
  float T = exp(-od);
  return col * T + atmoHaze(d) * (1.0 - T);
}
`;

// The sky dome. d: view direction, cam: camera position, pix: radians per pixel (for star size), withStars: 0 for the env map.
export const SKY = /* glsl */`
uniform vec3 uPlanetDir; uniform vec4 uPlanet;   // x angular radius, y city lights, z limb, w rotation
uniform vec3 uPlanetSun;
uniform float uGround;
vec2 octEnc(vec3 n){ n /= (abs(n.x) + abs(n.y) + abs(n.z)); vec2 p = n.xz;
  if (n.y < 0.0) p = (1.0 - abs(n.zx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.z >= 0.0 ? 1.0 : -1.0); return p*0.5 + 0.5; }
vec3 octDec(vec2 f){ f = f*2.0 - 1.0; vec3 n = vec3(f.x, 1.0 - abs(f.x) - abs(f.y), f.y); float t = max(-n.y, 0.0);
  n.x += n.x >= 0.0 ? -t : t; n.z += n.z >= 0.0 ? -t : t; return normalize(n); }
vec3 starLayer(vec3 d, float N, float seed, float dens, float gain, float pix, float tm){
  vec2 g = octEnc(d)*N, id = floor(g);
  float h = hash21(id + seed);
  if (h > dens) return vec3(0.0);
  vec2 off = vec2(hash21(id + seed + 7.1), hash21(id + seed + 3.7))*0.6 + 0.2;
  vec3 sd = octDec((id + off)/N);
  float a = length(cross(d, sd)), sg = pix*0.62;
  float m = hash21(id + seed + 11.3);
  float b = gain * (0.04 + 1.6*pow(m, 9.0));
  float tw = 0.86 + 0.14*sin(tm*(2.0 + m*5.0) + h*91.0);
  vec3 col = mix(vec3(1.0, 0.78, 0.56), vec3(0.70, 0.82, 1.0), hash21(id + seed + 5.9));
  return col * b * tw * exp(-0.5*a*a/(sg*sg));
}
float citySpots(vec2 p, float fp){
  // street grids rotated per district, sparkle of single lights, faded to the mean when the pixel footprint is large
  vec2 dq = floor(p/2600.0);
  float an = hash21(dq)*1.57; mat2 R = mat2(cos(an), -sin(an), sin(an), cos(an));
  vec2 q = R*p;
  vec2 gq = abs(fract(q/110.0) - 0.5)*110.0;
  float street = 1.0 - smoothstep(1.0, 1.0 + fp, min(gq.x, gq.y));
  vec2 lc = floor(q/18.0);
  float sp = step(0.86, hash21(lc)) * (0.4 + hash21(lc + 3.1));
  float det = street*0.55 + sp*0.9;
  return mix(det, 0.115 + 0.08, smoothstep(6.0, 40.0, fp));
}
vec3 cityAt(vec3 cam, vec3 d, out float tHit){
  tHit = (cam.y - uGround) / max(-d.y, 1e-4);
  vec3 p = cam + d*tHit;
  float fp = tHit * 0.0012 / max(-d.y, 0.05);
  float dist = fbm2(p.xz/9000.0 + 3.1), core = smoothstep(0.42, 0.78, dist) + 0.35*smoothstep(0.62, 0.9, fbm2(p.xz/2200.0 + 7.7));
  float l = citySpots(p.xz, fp) * core;
  vec3 c = vec3(0.0016, 0.0018, 0.0024) + l * mix(vec3(1.0, 0.52, 0.20), vec3(0.85, 0.88, 1.0), step(0.82, hash21(floor(p.xz/700.0)))) * 1.6;
  float T = exp(-tHit*5.5e-5);
  return c*T + atmoHaze(d)*(1.0 - T);
}
vec3 skyColor(vec3 d, vec3 cam, float pix, float tm, float withStars){
  float y = d.y;
  vec2 h = normalize(d.xz + vec2(1e-5));
  float ga = max(dot(h, normalize(uGlowDir.xz)), 0.0);
  if (y < -0.004) { float th; return cityAt(cam, d, th); }
  vec3 c = mix(atmoHaze(d), vec3(0.0020, 0.0060, 0.0080), smoothstep(0.0, 0.42, pow(max(y, 0.0), 0.7)));
  c += vec3(0.24, 0.085, 0.026) * pow(ga, 7.0) * exp(-max(y, 0.0)*28.0) * uGlow.x;   // the glow of a sun below the horizon
  float gc = max(dot(h, normalize(vec2(0.52, -0.85))), 0.0);
  c += vec3(1.0, 0.30, 0.065) * (pow(gc, 24.0)*0.24 + pow(gc, 300.0)*1.3) * exp(-abs(y + 0.002)*42.0) * uGlow.x;   // v15: hotter, more orange and a little taller   // a hot core on the right horizon (the reference's distant blaze), feeds the bloom and the streak
  c += vec3(0.035, 0.016, 0.009) * pow(ga, 2.0) * exp(-max(y, 0.0)*7.0) * uGlow.x;
  // Milky Way: a band across the upper sky with dark dust lanes
  vec3 nMW = normalize(vec3(0.42, 0.40, 0.81));
  float bd = dot(d, nMW), band = exp(-bd*bd*16.0);
  float mw = band * (0.35 + 0.9*fbm3(d*5.0 + 2.0));
  mw *= 1.0 - 0.75*smoothstep(0.50, 0.70, fbm3(d*13.0 + 9.0))*band;
  c += vec3(0.012, 0.013, 0.018) * mw * smoothstep(0.0, 0.25, y) * uGlow.y;
  vec3 st = vec3(0.0);
  if (withStars > 0.5) {
    st = starLayer(d, 520.0, 1.0, 0.10, 0.55, pix, tm) + starLayer(d, 1500.0, 17.0, 0.10, 0.16, pix, tm) + starLayer(d, 3200.0, 41.0, 0.25*mw + 0.03, 0.05, pix, tm);
    st *= smoothstep(0.0, 0.18, y);
  }
  // the planet: a night-side world with its cities lit, a thin crescent and a blue limb
  vec3 P = normalize(uPlanetDir);
  float rho = uPlanet.x, ca = dot(d, P), sr = sin(rho);
  float b = ca, cc = 1.0 - sr*sr, disc = b*b - cc;
  if (disc > 0.0) {
    float t = b - sqrt(disc);
    vec3 n = normalize(d*t - P);
    vec3 Ls = normalize(uPlanetSun);
    float lam = dot(n, Ls);
    float cr = uPlanet.w; vec3 nr = vec3(n.x*cos(cr) - n.z*sin(cr), n.y, n.x*sin(cr) + n.z*cos(cr));
    float lf = fbm3(nr*2.6 + 1.3); float land = smoothstep(0.47, 0.56, lf);
    float coast = 1.0 - smoothstep(0.0, 0.05, abs(lf - 0.50));
    float clouds = smoothstep(0.50, 0.78, fbm3(nr*6.0 + vec3(0.0, 4.0, 0.0)));
    float pc = length(fwidth(nr));
    float region = clamp(coast*0.8 + land*smoothstep(0.50, 0.72, fbm3(nr*9.0 + 5.0)), 0.0, 1.0);
    vec3 cid = floor(nr*330.0);
    vec3 sp = fract(nr*330.0) - 0.5; float sd = length(sp - (vec3(hash31(cid + 7.0), hash31(cid + 9.0), hash31(cid + 3.0)) - 0.5)*0.5);
    float spots = step(1.0 - 0.16*region - 0.003, hash31(cid)) * (0.4 + 2.2*pow(hash31(cid + 2.0), 4.0)) * exp(-sd*sd/max(pc*pc*330.0*330.0*0.5, 0.004));
    float lights = max(land, coast) * (spots + region*0.006) * (1.0 - clouds*0.85);
    vec3 night = vec3(0.032, 0.070, 0.115) * (0.7 + 0.5*land) + vec3(0.090, 0.130, 0.165)*clouds + vec3(1.0, 0.78, 0.50) * lights * uPlanet.y * 0.9;   // moonlit night side: oceans, land and cloud bands read, as in the reference
    vec3 day = mix(vec3(0.010, 0.025, 0.060), vec3(0.04, 0.045, 0.035), land) + vec3(0.22, 0.24, 0.28)*clouds;
    float dl = smoothstep(-0.02, 0.25, lam);
    vec3 pcol = mix(night, day*0.9, dl) * (1.0 - smoothstep(0.0, 0.3, lam)*0.0);
    float mu = max(dot(n, -d), 0.0);
    float limb = pow(1.0 - mu, 5.0);
    pcol += vec3(0.05, 0.14, 0.36) * limb * (0.35 + 1.6*smoothstep(-0.35, 0.3, lam)) * uPlanet.z;
    pcol = mix(pcol, atmoHaze(d), (1.0 - smoothstep(0.0, 0.10, y))*0.85);
    float edge = smoothstep(0.0, pix*1.5, sqrt(disc));
    c = mix(c + st, pcol, edge);
  } else {
    c += st;
  }
  // halo of the planet's atmosphere outside the disc
  float aa = acos(clamp(ca, -1.0, 1.0)) - rho;
  if (aa > 0.0) {
    float sd2 = dot(normalize(d - P*ca), normalize(uPlanetSun - P*dot(uPlanetSun, P)));
    c += vec3(0.03, 0.08, 0.20) * exp(-aa/0.010) * (0.3 + 1.2*smoothstep(-0.4, 0.8, sd2)) * uPlanet.z;
    c += vec3(0.006, 0.010, 0.020) * exp(-aa/0.08) * uPlanet.z;
  }
  return c;
}
`;
