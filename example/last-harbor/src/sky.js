import * as THREE from 'three';
import { FSPass, U } from './core.js';
import { ATMO, NOISE, SKY } from './glsl.js';

// ---------------------------------------------------------------------------------
// GPU-generated tileable noise volumes (Perlin-Worley base, Worley detail) + weather map
// (lifted from Last Autumn on Earth / sky.js)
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

export function makeNoise(renderer) {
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
// Sky backdrop, drawn inside the MSAA scene pass (never composited afterwards)
// ---------------------------------------------------------------------------------
export const SKY_UNI = () => ({
  uPlanetDir: { value: new THREE.Vector3(-0.60, 0.42, -0.68).normalize() },
  uPlanet: { value: new THREE.Vector4(0.37, 0.36, 1.6, 0.6) },
  uPlanetSun: { value: new THREE.Vector3(-0.75, 0.62, -0.30).normalize() },
  uGround: { value: -3400 },
});
const SKYBG_FRAG = NOISE + ATMO + SKY + /* glsl */`
uniform vec3 uCamR, uCamU, uCamF, uCamP; uniform vec2 uTan; uniform float uPix, uTime;
void main(){
  vec2 n = vUv*2.0 - 1.0;
  vec3 d = normalize(uCamF + uCamR*(n.x*uTan.x) + uCamU*(n.y*uTan.y));
  o = vec4(skyColor(d, uCamP, uPix, uTime, 1.0), 1.0);
}`;
export function makeSkyBackdrop(skyU) {
  const p = new FSPass(SKYBG_FRAG, {
    ...U, ...skyU,
    uCamR: { value: new THREE.Vector3() }, uCamU: { value: new THREE.Vector3() }, uCamF: { value: new THREE.Vector3() }, uCamP: { value: new THREE.Vector3() },
    uTan: { value: new THREE.Vector2() }, uPix: { value: 0.001 },
  });
  p.mesh.renderOrder = -1000;
  return p;
}

// ---------------------------------------------------------------------------------
// Environment for image-based lighting: night sky, the planet, and the cloud sea below lit by the jets and the glow
// ---------------------------------------------------------------------------------
export function makeEnvironment(renderer, skyU) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { ...U, ...skyU },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */`
      varying vec3 vD;
      ${NOISE}
      ${ATMO}
      ${SKY}
      void main(){
        vec3 d = normalize(vD);
        vec3 c = skyColor(d, vec3(0.0, 500.0, 0.0), 0.01, 0.0, 0.0);
        if (d.y < 0.0) {
          // the cloud sea seen from above: blue-grey, warm toward the glow, bright straight down where the jets hit it
          vec2 h = normalize(d.xz + 1e-5);
          float ga = max(dot(h, normalize(uGlowDir.xz)), 0.0), pa = max(dot(h, normalize(uSunDir.xz)), 0.0);
          vec3 cl = vec3(0.020, 0.026, 0.040) + vec3(0.028, 0.036, 0.055)*pa + vec3(0.12, 0.05, 0.02)*pow(ga, 4.0);
          cl += vec3(0.05, 0.08, 0.12) * pow(max(-d.y, 0.0), 6.0);
          c = mix(c, cl, smoothstep(0.0, -0.06, d.y));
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
