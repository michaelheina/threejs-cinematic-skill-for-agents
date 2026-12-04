// Shared GLSL: hash/value noise + the atmosphere model used by every material, the sky and the clouds.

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
float fbm2x(vec2 p, int oct){ float a = 0.5, s = 0.0, n = 0.0; for(int i=0;i<oct;i++){ s += a*vnoise2(p); n += a; p = p*2.03 + 17.1; a *= 0.5; } return s/n; }
`;

// Atmosphere: sky gradient, horizon haze, height fog, and cloud coverage (shared by cloud march + ground shadows).
export const ATMO = /* glsl */`
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec4 uFogP;    // x density @ ref height, y falloff, z ref height, w uniform density
uniform vec4 uCloudP;  // x cloud time, y coverage offset, zw wind (m/s)
uniform vec4 uCloudQ;  // x base alt, y top alt, z weather tile (m), w ground shadow strength
uniform sampler2D tWeather;
uniform vec4 uShadowN;  // near cloud shadows: x threshold, y strength

vec3 atmoHaze(vec3 d){
  vec2 h = normalize(d.xz + vec2(1e-5));
  float sa = max(dot(h, normalize(uSunDir.xz)), 0.0);
  vec3 c = mix(vec3(0.60, 0.67, 0.75), vec3(1.04, 0.935, 0.78)*uSunCol/vec3(1.0, 0.93, 0.80), sa*sa);
  return c * 0.92;
}
vec3 atmoSky(vec3 d){
  float y = clamp(d.y, 0.0, 1.0);
  float sa = max(dot(d, uSunDir), 0.0);
  vec3 zen = vec3(0.29, 0.39, 0.51);
  vec3 mid = vec3(0.54, 0.62, 0.67);
  vec3 c = mix(mid, zen, smoothstep(0.0, 0.75, y));
  c = mix(atmoHaze(d), c, smoothstep(0.0, 0.30, pow(y, 0.8)));
  c += vec3(1.0, 0.86, 0.66)*uSunCol/vec3(1.0, 0.93, 0.80) * (0.20*pow(sa, 5.0) + 0.8*pow(sa, 48.0));
  return c;
}
float atmoCoverW(float w, vec2 xz){
  float r = length(xz - vec2(-300.0, 0.0));
  r += 1900.0*(texture(tWeather, xz/9000.0 + vec2(0.17, 0.61)).g - 0.5) + 900.0*(texture(tWeather, xz/3100.0 + vec2(0.53, 0.29)).g - 0.5);   // v3.9: a ragged edge
  float bias = mix(-0.60, 0.06, smoothstep(2000.0, 6800.0, r));
  bias += 0.10 * smoothstep(9000.0, 22000.0, r);
  return clamp(w + bias + uCloudP.y, 0.0, 1.0);
}
float atmoCover(vec2 xz){
  vec2 wq = xz + uCloudP.zw * uCloudP.x;
  return atmoCoverW(texture(tWeather, wq / uCloudQ.z).r, xz);
}
float atmoCloudShadow(vec3 wp){
  // Ground shadows. Far away they follow the same weather map as the visible clouds; close to the camera
  // (where the clouds overhead are above the top of frame) smaller cloud shadows drift through now and then.
  float t = (uCloudQ.x + 600.0 - wp.y) / max(uSunDir.y, 0.05);
  vec2 xz = wp.xz + uSunDir.xz * t + uCloudP.zw * uCloudP.x;
  float far = smoothstep(350.0, 2200.0, length(wp.xz));
  float cf = smoothstep(0.42, 0.64, clamp(texture(tWeather, xz / uCloudQ.z).r + 0.05 + uCloudP.y, 0.0, 1.0));
  cf = max(cf, smoothstep(0.50, 0.80, texture(tWeather, xz / (uCloudQ.z*2.7) + vec2(0.71, 0.23)).r)*0.7);   // v3.12: the merged cloud bodies cast too
  float cn = smoothstep(uShadowN.x, uShadowN.x + 0.16, texture(tWeather, xz / 2700.0 + vec2(0.43, 0.17) + uShadowN.zw).g) * uShadowN.y;
  return mix(cn, cf, far);
}
vec3 atmoApply(vec3 col, vec3 wp, vec3 cam){
  vec3 v = wp - cam; float dist = length(v); vec3 d = v / max(dist, 1e-3);
  col *= mix(vec3(1.0), vec3(0.46, 0.52, 0.60), atmoCloudShadow(wp) * uCloudQ.w);
  float b = uFogP.y, dy = v.y;
  float k = abs(dy) > 0.01 ? (1.0 - exp(-b*dy)) / (b*dy) : 1.0;
  float mist = 0.45 + 1.1*texture(tWeather, wp.xz / 5200.0 + vec2(uCloudP.x*0.0004, 0.13)).g;   // patchy valley mist
  float od = uFogP.x * mist * exp(-b*(cam.y - uFogP.z)) * k * dist + uFogP.w * dist;
  float T = exp(-od);
  return col * T + atmoHaze(d) * (1.0 - T);
}
`;
