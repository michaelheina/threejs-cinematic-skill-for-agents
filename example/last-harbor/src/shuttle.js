import * as THREE from 'three';
import { makeHull, makeGlow, makeBeacons, lathe, mergeGeos } from './station.js';
import { U, W } from './core.js';

// A small transport shuttle: lathe fuselage along +Z (nose forward), stub wings, three engines with short plumes.
// Its flight is a pure function of trailer time.
export function buildShuttle(scene) {
  const G = new THREE.Group(); scene.add(G);
  const body = new THREE.Group(); G.add(body);
  const hull = makeHull({ env: 2.0, pan: [3.2, 1.8, 0.5, 1], wear: [0.12, 0.45, 0.5, 41.0], alb: [0.13, 0.135, 0.14] });   // light grey hull: reads against the night sky as in the reference
  const dark = makeHull({ env: 1.0, pan: [2.0, 1.2, 0.5, 1], wear: [0.08, 0.6, 0.3, 43.0], alb: [0.04, 0.042, 0.045] });
  const add = (g, m) => { const me = new THREE.Mesh(g, m); me.castShadow = true; me.receiveShadow = true; body.add(me); return me; };
  // fuselage (lathe round Y, then laid along Z): a long flattened hull with a dorsal spine
  const f = lathe([[0.1, -24], [2.6, -23.5], [4.2, -19], [4.8, -8], [4.7, 6], [3.8, 15], [2.4, 21], [0.9, 25], [0.1, 26.5]], 64);
  f.scale(1.25, 1, 0.62); f.rotateX(Math.PI / 2); add(f, hull);
  const parts = [];
  { const sp = new THREE.BoxGeometry(2.2, 1.6, 30); sp.translate(0, 3.2, -4); parts.push(sp); }
  // canopy: a thin lit strip
  { const c = new THREE.BoxGeometry(3.4, 0.35, 2.0); c.rotateX(-0.32); c.translate(0, 2.35, 17.2); body.add(new THREE.Mesh(c, makeGlow(0.05, 0.09, 0.13))); }
  // swept wings with engine nacelles at the tips, a pair of tail fins
  for (const s of [-1, 1]) {
    const w = new THREE.BoxGeometry(13, 0.6, 10); w.translate(s * 9.5, -0.4, -9); w.rotateY(s * 0.32); parts.push(w);
    const e = new THREE.CylinderGeometry(1.7, 2.1, 15, 18); e.rotateX(Math.PI / 2); e.translate(s * 15.0, -0.4, -14); parts.push(e);
    const r = new THREE.TorusGeometry(2.0, 0.35, 6, 18); r.translate(s * 15.0, -0.4, -21.3); parts.push(r);
    const fin = new THREE.BoxGeometry(0.5, 5.5, 6); fin.translate(s * 2.4, 4.0, -19); fin.rotateZ(s * 0.3); parts.push(fin);
  }
  add(mergeGeos(parts), dark);
  // engine glow discs + short additive plumes
  const glowM = makeGlow(0.07, 0.12, 0.22);
  const plumeM = new THREE.ShaderMaterial({
    uniforms: { uK: { value: 1 }, uTime: U.uTime },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform float uK, uTime; varying vec2 vU;
      void main(){ float y = clamp(vU.y, 0.0, 1.0); float a = pow(y, 2.5) * (0.85 + 0.15*sin(uTime*60.0 + y*20.0)); vec3 c = mix(vec3(0.35, 0.6, 1.0), vec3(0.8, 0.9, 1.0), y);
        gl_FragColor = vec4(c*a*uK*0.6, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  for (const [x, y, z, r] of [[-15.0, -0.4, -21.6, 1.2], [15.0, -0.4, -21.6, 1.2]]) {
    const d = new THREE.CircleGeometry(r, 24); d.rotateY(Math.PI); d.translate(x, y, z); body.add(new THREE.Mesh(d, glowM));
    const p = new THREE.ConeGeometry(r * 0.9, r * 9, 16, 1, true); p.rotateX(-Math.PI / 2); p.translate(x, y, z - r * 4.5); body.add(new THREE.Mesh(p, plumeM));
  }
  const engPts = new THREE.BufferGeometry(); engPts.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-15, -0.4, -22.5, 15, -0.4, -22.5]), 3));
  const engM = new THREE.ShaderMaterial({ uniforms: { uPx: { value: 1 }, uK: { value: 0 } },
    vertexShader: 'uniform float uPx; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = uPx*7.0; }',
    fragmentShader: 'uniform float uK; void main(){ vec2 p = gl_PointCoord*2.0 - 1.0; float a = exp(-dot(p,p)*5.0); gl_FragColor = vec4(vec3(0.55, 0.75, 1.0)*a*uK, 1.0); }',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const eng = new THREE.Points(engPts, engM); eng.frustumCulled = false; body.add(eng);
  const beacons = makeBeacons(body, [[-15.6, 1.8, -8, 0.0, [1.0, 0.06, 0.03]], [15.6, 1.8, -8, 0.0, [0.1, 1.0, 0.25]], [0, 4.4, -18, 0.5, [1, 1, 1]], [0, -3.2, 6, 0.25, [1.0, 0.1, 0.04]]]);
  G.scale.setScalar(1.0);

  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  // Two appearances. (1) 12.1-16.1: a fast pass far behind the station, left to right as seen from the side camera of the
  // 'pass' shot, with its flyby sound. (2) 40-48: the slow approach in the reference frame, upper left. In between it is parked
  // far away, out of every shot.
  const PASS = { t0: 11.6, t1: 16.6, c: new THREE.Vector3(1110, 690, -670), r: new THREE.Vector3(0.514, 0, 0.857), half: 1900 };
  const K = [[38, -1300, 960, -1100], [40.26, -1000, 950, -850], [44, -985, 950, -832], [48.3, -970, 950, -812], [56, -940, 945, -780]];   // hero: a transport drifting by beside the planet, as in the reference (held in place through the push-in)   // hero: drifting by beside the planet, as in the reference
  const cr = (p0, p1, p2, p3, u) => 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u);
  const path = (t, out) => {
    if (t < 20) {
      const u = Math.max(-0.2, Math.min(1.2, (t - PASS.t0) / (PASS.t1 - PASS.t0)));
      return out.copy(PASS.c).addScaledVector(PASS.r, -PASS.half + 2 * PASS.half * u).add(new THREE.Vector3(0, 40 * Math.sin(u * 3.0), 0));
    }
    if (t < 38) return out.set(-9000, 600, 9000 - (t - 20) * 10);
    let i = 1; while (i < K.length - 2 && t > K[i + 1][0]) i++;
    const k0 = K[i - 1], k1 = K[i], k2 = K[i + 1], k3 = K[Math.min(i + 2, K.length - 1)];
    const u = Math.max(-0.5, Math.min(1.5, (t - k1[0]) / (k2[0] - k1[0])));
    return out.set(cr(k0[1], k1[1], k2[1], k3[1], u), cr(k0[2], k1[2], k2[2], k3[2], u), cr(k0[3], k1[3], k2[3], k3[3], u));
  };
  return {
    group: G, beacons, engM,
    pos: new THREE.Vector3(),
    at(t, out = new THREE.Vector3()) { return path(t, out); },
    update(T, trailer, time) {
      const t = trailer ? T : 40 + (time % 16);
      path(t, tmp); path(t + 0.25, tmp2);
      G.position.copy(tmp); this.pos.copy(tmp);
      G.scale.setScalar(t >= 38 ? 2.6 : 1.0);   // in the hero frame it is a big transport ~130 m long, 2 km out
      G.lookAt(tmp2);
      const turn = Math.sin(t * 0.21) * 0.12; body.rotation.z = -0.10 + turn;
      plumeM.uniforms.uK.value = t < 20 ? 6.0 : 1.0;                 // far away on the pass: the engines must read as a streak of light
      glowM.color.setRGB(0.07, 0.12, 0.22).multiplyScalar(t < 20 ? 30 : 1);
      engM.uniforms.uK.value = t < 20 ? 40.0 : 4.0;
    },
  };
}
