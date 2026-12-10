import * as THREE from 'three';
import { ATMO } from './glsl.js';

// ---- fullscreen pass helper (lifted from Last Autumn on Earth) ------------------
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

// ---- world layout (metres). The cloud sea tops out around y = 0..150; the station hangs above it. ----
export const W = {
  Y0: 520,            // centre of the station drum
  slab: [-620, 520],  // cloud layer bottom / highest billow tops
  ground: -3400,      // the lit city far below the clouds
};

// ---- shared uniforms (same objects referenced by every material) -------------
export const U = {
  uSunDir: { value: new THREE.Vector3(-0.78, 0.50, 0.30).normalize() },   // the key: cold light of the big planet / moon, upper left
  uSunCol: { value: new THREE.Vector3(0.62, 0.74, 1.0) },
  uGlowDir: { value: new THREE.Vector3(0.80, 0.0, -0.60).normalize() },  // warm horizon glow (a sunset under the curve of the world), right
  uGlow: { value: new THREE.Vector4(0.6, 1, 0, 0) },                       // x glow strength, y sky brightness
  uFogP: { value: new THREE.Vector4(1.1e-4, 0.0045, 140.0, 1.0e-5) },   // x density at ref height, y falloff, z ref height, w uniform density
  uJets: { value: new THREE.Vector4(1, 1, 0, 0) },                      // x thrust (brightness), y length scale, z flare pulse
  uTime: { value: 0 },
  tWeather: { value: null },
};

// ---- replace three's fog chunks with the night atmosphere ---------------------------
export function installAtmosphere() {
  THREE.ShaderChunk.fog_pars_vertex = '#ifdef USE_FOG\n varying vec3 vAtmoV;\n#endif\n';
  THREE.ShaderChunk.fog_vertex = '#ifdef USE_FOG\n vAtmoV = mvPosition.xyz;\n#endif\n';
  THREE.ShaderChunk.fog_pars_fragment = '#ifdef USE_FOG\n varying vec3 vAtmoV;\n' + ATMO + '\n#endif\n';
  THREE.ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
  {
    vec3 aW = cameraPosition + transpose(mat3(viewMatrix)) * vAtmoV;
    gl_FragColor.rgb = atmoApply(gl_FragColor.rgb, aW, cameraPosition);
    // single-pixel glints / emissive points: cap them before the MSAA resolve
    float aM = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
    gl_FragColor.rgb *= min(1.0, 40.0 / max(aM, 1e-3));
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
  mat.fog = true;
  return mat;
}

export function rep(src, a, b) {
  if (!src.includes(a)) console.warn('shader patch target not found:', a);
  return src.replace(a, b);
}

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
