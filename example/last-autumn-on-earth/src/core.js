import * as THREE from 'three';
import { ATMO } from './glsl.js';

// ---- fullscreen pass helper -------------------------------------------------
const FS_GEO = new THREE.BufferGeometry();
FS_GEO.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const FS_CAM = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const FS_VERT = /* glsl */`
in vec3 position; out vec2 vUv;
void main(){ vUv = position.xy*0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class FSPass {
  constructor(frag, uniforms = {}, opts = {}) {
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: FS_VERT,
      fragmentShader: 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler3D;\nin vec2 vUv;\nlayout(location=0) out vec4 o;\n' + frag,
      uniforms, depthTest: false, depthWrite: false, ...opts,
    });
    this.u = this.mat.uniforms;
    this.mesh = new THREE.Mesh(FS_GEO, this.mat);
    this.mesh.frustumCulled = false;
  }
  render(renderer, target, layer = 0) {
    renderer.setRenderTarget(target, layer);
    renderer.render(this.mesh, FS_CAM);
  }
}

export function rt(w, h, o = {}) {
  return new THREE.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, generateMipmaps: false, ...o,
  });
}

// ---- shared uniforms (same objects referenced by every material) -------------
export const U = {
  uSunDir: { value: new THREE.Vector3(-0.80, 0.56, 0.22).normalize() },
  uSunCol: { value: new THREE.Vector3(1.0, 0.93, 0.80) },
  uFogP: { value: new THREE.Vector4(1.6e-4, 0.02, -95.0, 0.36e-4) },
  uCloudP: { value: new THREE.Vector4(0, 0.07, 26.0, -10.0) },   // wind doubled for a stormy, faster sky (was 13, -5)
  uCloudQ: { value: new THREE.Vector4(1250.0, 6800.0, 34000.0, 0.85) },
  tWeather: { value: null },
  uShadowN: { value: new THREE.Vector4(0.64, 0.66, 0, 0) },
  uTime: { value: 0 },
};

// ---- sun height drives the light (after the transmittance model in nolarth's Galata Tower scene) --------------------
// Sunlight reaching the ground through a spherical atmosphere: Rayleigh, Mie (dusty air: thicker aerosol) and ozone optical
// depth along the slant path. Lowering the sun reddens and dims it exactly as the air does; colours are taken relative to
// the reference sun the scene was graded under (34 deg), so a 34 deg sun leaves everything as it was.
const ATM = { Rg: 6360, Rt: 6460, bR: [5.802e-3, 13.558e-3, 33.1e-3], bM: 3.996e-3 + 4.4e-3, bO: [0.65e-3, 1.881e-3, 0.085e-3] };
export function sunTransmittance(sunY, h = 0.1, dust = 1.8) {
  const oy = ATM.Rg + h, sx = Math.sqrt(Math.max(0, 1 - sunY * sunY)), b = oy * sunY, c = oy * oy - ATM.Rt * ATM.Rt;
  const len = -b + Math.sqrt(Math.max(0, b * b - c)), N = 64;
  let odR = 0, odM = 0, odO = 0;
  for (let i = 0; i < N; i++) {
    const t = ((i + 0.5) / N) ** 2 * len, dt = (2 * (i + 0.5) / N) * (len / N);
    const alt = Math.max(0, Math.hypot(sx * t, oy + sunY * t) - ATM.Rg);
    odR += Math.exp(-alt / 8) * dt; odM += Math.exp(-alt / 1.2) * dt; odO += Math.max(0, 1 - Math.abs(alt - 25) / 15) * dt;
  }
  return [0, 1, 2].map((k) => Math.exp(-(ATM.bR[k] * odR + ATM.bM * dust * odM + ATM.bO[k] * odO)));
}
export const SUN = { el: 34, lum: 1 };
export function setSun(elDeg, azDeg = null) {
  const ref = new THREE.Vector3(-0.80, 0.56, 0.22).normalize();
  const az = azDeg === null ? Math.atan2(ref.z, ref.x) : azDeg * Math.PI / 180, el = elDeg * Math.PI / 180;
  U.uSunDir.value.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  const T0 = sunTransmittance(ref.y), T1 = sunTransmittance(Math.sin(el));
  const c = [1.0, 0.93, 0.80].map((v, k) => v * T1[k] / T0[k]), m = Math.max(...c);
  U.uSunCol.value.set(c[0] / m, c[1] / m, c[2] / m);
  SUN.el = elDeg; SUN.lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / (0.2126 + 0.7152 * 0.93 + 0.0722 * 0.80);
}

// ---- replace three's fog chunks with our atmosphere ---------------------------
export function installAtmosphere() {
  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vAtmoV;\n#endif\n';
  THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vAtmoV = mvPosition.xyz;\n#endif\n';
  THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vAtmoV;\n' + ATMO + '\n#endif\n';
  THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
  {
    vec3 aW = cameraPosition + transpose(mat3(viewMatrix)) * vAtmoV;
    gl_FragColor.rgb = atmoApply(gl_FragColor.rgb, aW, cameraPosition);
    // single-pixel sun glints are thousands of times brighter than anything else; cap them before the MSAA resolve
    float aM = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
    gl_FragColor.rgb *= min(1.0, 14.0 / max(aM, 1e-3));
  }
#endif
`;
}

let KEY = 0;
// Every material goes through this: binds shared uniforms and optional shader surgery.
export function patch(mat, hook, extraUniforms) {
  const key = 'p' + (KEY++);
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    if (extraUniforms) Object.assign(s.uniforms, extraUniforms);
    if (hook) hook(s);
    mat.userData.shader = s;
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

export function rep(src, a, b) {
  if (!src.includes(a)) console.warn('shader patch target not found:', a);
  return src.replace(a, b);
}

// deterministic rng
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
