// Motes of dust drifting in the air round the lens (after akella's "Under the beeches", Codevember 2026 day 24 — idea
// only). They are seen only where the sun reaches them (sun shadow map + cloud shadow), brightest looking toward the sun,
// and twinkle as they tumble. Every mote's place is a pure function of time, wrapped into a box that travels with the
// camera, so any frame renders the same in any order. Near ones are out of focus, so they are drawn as soft discs whose
// size follows the lens blur and whose brightness is spread over that disc.
import * as THREE from 'three';
import { U, mulberry } from './core.js';
import { ATMO } from './glsl.js';

export function buildMotes(scene, { count = 20000, box = 36 } = {}) {
  const R = mulberry(2401), g = new THREE.BufferGeometry();
  const p = new Float32Array(count * 3), r = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    p.set([R() * box, R() * box * 0.55, R() * box], i * 3);
    r.set([R(), R(), R(), R()], i * 4);
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aR', new THREE.BufferAttribute(r, 4));
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U, tSM: { value: null }, uSM: { value: new THREE.Matrix4() }, uOn: { value: new THREE.Vector4(0, 1, 1, 0) },
      uBox: { value: new THREE.Vector3(box, box * 0.55, box) }, uLens: { value: new THREE.Vector4(30, 10, 11, 1) } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
      precision highp sampler2DShadow;
      uniform sampler2DShadow tSM; uniform mat4 uSM; uniform vec4 uOn, uLens; uniform vec3 uBox; uniform float uTime;
      attribute vec4 aR; varying float vI; varying float vSoft;
      ${ATMO}
      void main(){
        // drift: downwind, slowly sinking and rising, each its own lazy loop
        vec3 d = vec3(0.94, 0.0, 0.34)*uTime*(0.35 + 0.5*aR.x)
               + vec3(sin(uTime*(0.11 + 0.2*aR.y) + aR.z*6.28), 0.6*sin(uTime*(0.07 + 0.13*aR.z) + aR.w*6.28) - 0.05*uTime*aR.w, cos(uTime*(0.09 + 0.17*aR.w) + aR.y*6.28))*(0.6 + 1.4*aR.x);
        vec3 lo = cameraPosition - uBox*vec3(0.5, 0.35, 0.5);
        vec3 wp = lo + mod(position + d - lo, uBox);
        vec4 mv = viewMatrix*vec4(wp, 1.0); float z = -mv.z;
        // sun reaching this mote
        float vis = 1.0 - 0.95*atmoCloudShadow(wp);
        vec4 sc = uSM*vec4(wp, 1.0); vec3 s = sc.xyz/sc.w;
        if (uOn.x > 0.5 && s.x > 0.0 && s.x < 1.0 && s.y > 0.0 && s.y < 1.0 && s.z < 1.0) vis *= texture(tSM, vec3(s.xy, s.z - 0.002));
        vec3 V = normalize(wp - cameraPosition);
        float mu = dot(V, normalize(uSunDir)), g = 0.72, ph = (1.0 - g*g)/pow(1.0 + g*g - 2.0*g*mu, 1.5);   // forward scattering
        float tw = pow(abs(sin(uTime*(1.5 + 4.0*aR.y) + aR.x*31.0)), 6.0);                                   // a flat flake catching the sun as it turns
        float coc = min(uLens.x*abs(1.0/max(z, 0.05) - 1.0/uLens.y), uLens.z)*uLens.w;                       // lens blur in px, as the DOF pass
        float core = 1.6*uLens.w, size = max(core, 2.0*coc);
        gl_PointSize = size;
        float fade = smoothstep(0.25, 1.2, z)*(1.0 - smoothstep(uBox.z*0.35, uBox.z*0.5, z));
        vI = vis*ph*(0.25 + 1.75*tw)*fade*uOn.y*(core*core)/(size*size)*1.2;
        vSoft = clamp(coc/max(size*0.5, 1.0), 0.0, 1.0);
        gl_Position = projectionMatrix*mv;
        if (vI < 1e-4) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying float vI; varying float vSoft; uniform vec3 uSunCol;
      void main(){
        vec2 q = gl_PointCoord*2.0 - 1.0; float r = dot(q, q); if (r > 1.0) discard;
        float disc = mix(exp(-r*5.0), smoothstep(1.0, 0.75, r)*(0.75 + 0.25*r), vSoft);   // bokeh discs are flat with a brighter rim
        gl_FragColor = vec4(uSunCol*vec3(1.0, 0.93, 0.80)*vI*disc, 1.0);
      }`,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 20; scene.add(pts);
  return {
    update(sunLight, dof, pxScale, on = 1) {
      const u = m.uniforms, sm = sunLight && sunLight.shadow.map && sunLight.shadow.map.depthTexture;
      u.tSM.value = sm || null; if (sm) u.uSM.value.copy(sunLight.shadow.matrix); u.uOn.value.set(sm ? 1 : 0, on, 1, 0);
      u.uLens.value.set(dof[0], Math.max(dof[1], 0.5), dof[2], pxScale);
      pts.visible = on > 0;
    },
  };
}
