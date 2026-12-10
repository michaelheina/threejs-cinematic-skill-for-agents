import * as THREE from 'three';
import { makeHull, lathe, mergeGeos } from './station.js';

// Distant traffic round the station: a few small craft crossing, arriving and leaving. Each flight is a pure function of
// trailer time (seekable, renderable frame by frame). Far away they read as engine glow and navigation lights.
const FLIGHTS = [
  // [t0, t1, from, to, size m, ease]   ease: 0 linear, 1 arriving (slows down), 2 leaving (speeds up)
  [0, 56, [-5200, 1250, -3600], [5600, 1350, -4200], 70, 0],     // a freighter crossing behind the station
  [4, 52, [4800, 1700, -2600], [560, 560, -260], 46, 1],         // a lighter coming in to dock, from the right
  [0, 56, [-420, 620, 380], [-4600, 2100, 3800], 40, 2],         // one leaving, climbing away to the left
  [0, 56, [-6400, 2300, -7800], [5200, 2100, -8800], 110, 0],    // a big hauler high and far
  [10, 56, [6200, 520, 2200], [-5200, 560, -1600], 52, 0],       // low over the cloud deck, right to left
  [20, 56, [-3000, 1500, -1500], [-700, 900, -400], 38, 1],      // a second arrival from the left
];

export function buildTraffic(scene) {
  const hull = makeHull({ env: 1.8, pan: [3.0, 1.8, 0.5, 1], wear: [0.15, 0.5, 0.4, 61.0], alb: [0.11, 0.115, 0.12] });
  const f = lathe([[0.1, -0.5], [0.09, -0.48], [0.13, -0.3], [0.13, 0.25], [0.08, 0.45], [0.01, 0.52]], 24);   // unit-length hull along Y
  f.scale(1, 1, 0.6); f.rotateX(Math.PI / 2);
  const w = new THREE.BoxGeometry(0.62, 0.025, 0.22); w.translate(0, -0.02, -0.15);
  const geo = mergeGeos([f, w]);
  const crafts = [];
  const lightsP = new Float32Array(FLIGHTS.length * 4 * 3), lightsC = new Float32Array(FLIGHTS.length * 4 * 3), lightsS = new Float32Array(FLIGHTS.length * 4);
  for (const fl of FLIGHTS) { const m = new THREE.Mesh(geo, hull); m.scale.setScalar(fl[4]); scene.add(m); crafts.push(m); }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.BufferAttribute(lightsP, 3)); lg.setAttribute('aCol', new THREE.BufferAttribute(lightsC, 3)); lg.setAttribute('aS', new THREE.BufferAttribute(lightsS, 1));
  const lm = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: 1 } },
    vertexShader: 'attribute vec3 aCol; attribute float aS; uniform float uPx; varying vec3 vC; void main(){ vec4 mv = modelViewMatrix*vec4(position, 1.0); gl_Position = projectionMatrix*mv; vC = aCol; gl_PointSize = uPx*aS*clamp(2600.0/(-mv.z), 0.7, 2.2); }',
    fragmentShader: 'varying vec3 vC; void main(){ vec2 p = gl_PointCoord*2.0 - 1.0; float a = exp(-dot(p, p)*4.0); gl_FragColor = vec4(vC*a, 1.0); }',
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const lights = new THREE.Points(lg, lm); lights.frustumCulled = false; scene.add(lights);
  const pos = (fl, T) => {
    let u = Math.min(Math.max((T - fl[0]) / (fl[1] - fl[0]), 0), 1);
    if (fl[5] === 1) u = 1 - (1 - u) ** 2; else if (fl[5] === 2) u = u * u;
    return new THREE.Vector3(...fl[2]).lerp(new THREE.Vector3(...fl[3]), u);
  };
  const tmp = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  return {
    lm,
    update(T) {
      FLIGHTS.forEach((fl, i) => {
        const p = pos(fl, T), q = pos(fl, T + 0.25), m = crafts[i];
        const vis = T >= fl[0] - 0.01 && T <= fl[1] + 0.01;
        m.visible = vis; m.position.copy(p);
        if (q.distanceToSquared(p) > 1e-4) m.lookAt(q); else m.lookAt(pos(fl, fl[1]));
        tmp.subVectors(q, p).normalize(); side.crossVectors(tmp, up).normalize();
        const s = fl[4], blink = (Math.sin((T + i * 0.37) * Math.PI * 2 * 0.8) > 0.92) ? 1 : 0;
        const L = [
          [p.clone().addScaledVector(tmp, -0.5 * s), [4.5, 6.4, 10.0], 8.0],                     // engine glow, aft
          [p.clone().addScaledVector(side, -0.31 * s), [5.0, 0.35, 0.2], 3.2],                  // port red
          [p.clone().addScaledVector(side, 0.31 * s), [0.3, 4.0, 1.2], 3.2],                    // starboard green
          [p.clone().addScaledVector(up, 0.08 * s), [6.0 * blink, 6.0 * blink, 6.0 * blink], 4.0],  // white strobe
        ];
        L.forEach(([pp, c, sz], j) => { const k = i * 4 + j; lightsP.set([pp.x, pp.y, pp.z], k * 3); lightsC.set(vis ? c : [0, 0, 0], k * 3); lightsS[k] = sz; });
      });
      lg.attributes.position.needsUpdate = true; lg.attributes.aCol.needsUpdate = true; lg.attributes.aS.needsUpdate = true;
    },
  };
}
