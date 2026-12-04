import * as THREE from 'three';
import { U, patch, mulberry } from './core.js';
import { ATMO } from './glsl.js';
import { makeFlocks } from './boids.js';

// ---- birds: three boid flocks; simulation on the CPU, wings and orientation in the vertex shader ----
// A smooth bird (~330 triangles): a lofted body with head and beak, a fanned notched tail, cambered wings with a curved
// leading edge and five separate primary feathers at each tip. Indexed, with averaged normals so it shades round.
function birdMesh() {
  const pos = [], part = [], idx = [];
  const v = (x, y, z, w) => { pos.push(x, y, z); part.push(w); return pos.length / 3 - 1; };
  const quad = (a, b, c, d) => idx.push(a, b, c, a, c, d);
  // body: rings along z, elliptic section, radius profile with a neck and head
  const ZS = [-0.13, -0.08, -0.02, 0.05, 0.12, 0.19, 0.25, 0.29, 0.33, 0.36], RS = [0.035, 0.06, 0.085, 0.095, 0.09, 0.072, 0.05, 0.052, 0.045, 0.025], SEG = 10;
  const rings = ZS.map((z, i) => { const r = []; for (let k = 0; k < SEG; k++) { const a = k / SEG * Math.PI * 2; r.push(v(Math.cos(a) * RS[i] * 1.05, Math.sin(a) * RS[i] * 0.95 + (i >= 6 ? 0.018 : 0), z, 0)); } return r; });
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < SEG; k++) quad(rings[i][k], rings[i][(k + 1) % SEG], rings[i + 1][(k + 1) % SEG], rings[i + 1][k]);
  const beak = v(0, 0.012, 0.43, 0), back = v(0, 0, -0.15, 0);
  for (let k = 0; k < SEG; k++) { idx.push(rings[rings.length - 1][k], rings[rings.length - 1][(k + 1) % SEG], beak); idx.push(rings[0][(k + 1) % SEG], rings[0][k], back); }
  // tail: a fan with a shallow notch
  const tailPts = [[-0.035, -0.09], [-0.12, -0.36], [-0.06, -0.39], [0, -0.35], [0.06, -0.39], [0.12, -0.36], [0.035, -0.09]];
  const tRoot = v(0, 0, -0.07, 0), tv = tailPts.map(([x, z]) => v(x, 0.005, z, 0));
  for (let k = 0; k < tv.length - 1; k++) idx.push(tRoot, tv[k], tv[k + 1]);
  // wings
  const lerp = (a, b, t) => a + (b - a) * t;
  const curve = (pts, x) => { for (let i = 0; i < pts.length - 1; i++) if (x <= pts[i + 1][0]) { const t = (x - pts[i][0]) / (pts[i + 1][0] - pts[i][0]); const s = t * t * (3 - 2 * t); return lerp(pts[i][1], pts[i + 1][1], s); } return pts[pts.length - 1][1]; };
  const LE = [[0.05, 0.14], [0.22, 0.19], [0.37, 0.205], [0.52, 0.14], [0.66, 0.04], [0.80, -0.13]];
  const TE = [[0.05, -0.08], [0.22, -0.06], [0.40, -0.02], [0.50, -0.01]];
  for (const sd of [1, -1]) {
    const SX = [0.05, 0.12, 0.19, 0.26, 0.33, 0.40, 0.47], CH = 4, grid = [];
    for (const x of SX) {
      const le = curve(LE, x), te = curve(TE, x), row = [];
      for (let c = 0; c <= CH; c++) { const t = c / CH, z = lerp(le, te, t); row.push(v(sd * x, 0.028 * Math.sin(Math.PI * Math.pow(t, 0.7)) * (1 - x), z, 1)); }
      grid.push(row);
    }
    for (let i = 0; i < grid.length - 1; i++) for (let c = 0; c < CH; c++) sd > 0 ? quad(grid[i][c], grid[i + 1][c], grid[i + 1][c + 1], grid[i][c + 1]) : quad(grid[i][c], grid[i][c + 1], grid[i + 1][c + 1], grid[i + 1][c]);
    // hand: five primaries fanning out from the wrist, gaps between them
    const wx = 0.47, wle = curve(LE, wx), wte = curve(TE, wx);
    for (let f = 0; f < 5; f++) {
      const t0 = f / 5, t1 = (f + 0.82) / 5;
      const r0 = lerp(wle, wte, t0), r1 = lerp(wle, wte, t1);
      const tipX = 0.80 - f * 0.045, tipZ = -0.13 - f * 0.035, w = 0.022 - f * 0.002;
      const a = v(sd * wx, 0.01, r0, 1), b = v(sd * wx, 0.01, r1, 1);
      const mx = lerp(wx, tipX, 0.6), mz = lerp((r0 + r1) / 2, tipZ, 0.6);
      const c = v(sd * mx, 0.004, mz - w, 1), d = v(sd * mx, 0.004, mz + w, 1), e = v(sd * tipX, 0, tipZ, 1);
      if (sd > 0) { quad(a, d, c, b); idx.push(d, e, c); } else { quad(a, b, c, d); idx.push(d, c, e); }
    }
  }
  // averaged normals
  const nrm = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx2 = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx2 - ux * wz, nz = ux * wy - uy * wx2;
    for (const q of [a, b, c]) { nrm[q] += nx; nrm[q + 1] += ny; nrm[q + 2] += nz; }
  }
  for (let i = 0; i < nrm.length; i += 3) { const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1; nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l; }
  return { pos, part, nrm: Array.from(nrm), idx };
}

export function buildBirds(scene, env, t0) {
  const { pos, part, nrm, idx } = birdMesh();
  const flocks = makeFlocks(mulberry(77), env, t0);
  const N = flocks.reduce((a, f) => a + f.n, 0);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); g.setIndex(idx);
  const mk = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(N * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const aPos = mk(3), aFw = mk(3), aUp = mk(3), aWing = mk(4);
  g.setAttribute('aPos', aPos); g.setAttribute('aFw', aFw); g.setAttribute('aUp', aUp); g.setAttribute('aWing', aWing);
  g.instanceCount = N;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U }, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute float aPart; attribute vec3 aPos, aFw, aUp; attribute vec4 aWing; varying vec3 vW; varying vec3 vUp; varying float vSpan; varying float vBlur; varying vec3 vN;
      void main(){
        vec3 fw = normalize(aFw), up = normalize(aUp - fw*dot(aUp, fw)), rt = cross(fw, up);
        vec3 lp = position; float sx = sign(lp.x), span = abs(lp.x);
        vec3 ln = normal;
        if (aPart > 0.5) {   // shoulder and wrist bend smoothly (soft hinge), the normal turns with the surface
          float k = smoothstep(0.28, 0.46, span), inner = mix(span, 0.37, k), outer = span - inner;
          float y0 = lp.y;
          lp.y = y0 + sin(aWing.x)*inner + sin(aWing.y)*outer;
          lp.x = sx*(cos(aWing.x)*inner + cos(aWing.y)*outer);
          float ang = sx*mix(aWing.x, aWing.y, k), c = cos(ang), sn = sin(ang);
          ln = vec3(normal.x*c - normal.y*sn, normal.x*sn + normal.y*c, normal.z);
        }
        vW = aPos + (rt*lp.x + up*lp.y + fw*lp.z) * aWing.z;
        vN = rt*ln.x + up*ln.y + fw*ln.z;
        vUp = up; vSpan = span * aPart; vBlur = aWing.w * aPart * smoothstep(0.1, 0.7, span);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vW; varying vec3 vUp; varying float vSpan; varying float vBlur; varying vec3 vN;
      ${ATMO}
      void main(){
        vec3 n = normalize(vN);
        if (dot(n, cameraPosition - vW) < 0.0) n = -n;
        float upper = step(0.0, dot(n, vUp));
        vec3 base = mix(vec3(0.36, 0.29, 0.22), vec3(0.17, 0.115, 0.075), upper);
        base *= mix(1.0, 0.55, smoothstep(0.45, 0.74, vSpan));
        vec3 amb = mix(vec3(0.46, 0.36, 0.24), vec3(0.52, 0.56, 0.62), n.y*0.5 + 0.5);
        float thru = (1.0 - upper) * smoothstep(0.2, 0.7, vSpan) * max(dot(-n, uSunDir), 0.0);   // light through the flight feathers
        vec3 col = base * (amb + uSunCol*2.1*max(dot(n, uSunDir), 0.0) + uSunCol*vec3(1.0, 0.8, 0.55)*0.9*thru);
        // against the sun the flight feathers let light through, golden, more toward the free edge and the tip; the body and
        // the stacked coverts stay a dark silhouette (idea from akella's raptor in "Under the beeches")
        float back = pow(clamp(dot(normalize(vW - cameraPosition), normalize(uSunDir)), 0.0, 1.0), 4.0);
        col += uSunCol*vec3(1.0, 0.68, 0.34)*0.6*back*smoothstep(0.28, 0.85, vSpan);
        gl_FragColor = vec4(atmoApply(col, vW, cameraPosition), 1.0 - 0.6*clamp(vBlur, 0.0, 1.0));   // fast wing tips smear (coverage)
      }`,
  });
  m.alphaToCoverage = true;
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; scene.add(mesh);
  const write = () => {
    let k = 0;
    for (const f of flocks) for (let i = 0; i < f.n; i++, k++) {
      const i3 = i * 3, k3 = k * 3, k4 = k * 4, am = f.amp[i], ph = f.phase[i];
      aPos.array[k3] = f.p[i3]; aPos.array[k3 + 1] = f.p[i3 + 1]; aPos.array[k3 + 2] = f.p[i3 + 2];
      aFw.array[k3] = f.v[i3]; aFw.array[k3 + 1] = f.v[i3 + 1]; aFw.array[k3 + 2] = f.v[i3 + 2];
      aUp.array[k3] = f.up[i3]; aUp.array[k3 + 1] = f.up[i3 + 1]; aUp.array[k3 + 2] = f.up[i3 + 2];
      aWing.array[k4] = am * (0.44 * Math.sin(ph) + 0.06) + (1 - am) * 0.17;
      aWing.array[k4 + 1] = am * (0.66 * Math.sin(ph - 0.8) - 0.04) + (1 - am) * 0.03;
      aWing.array[k4 + 2] = f.size[i];
      aWing.array[k4 + 3] = am * Math.abs(Math.cos(ph - 0.8));
    }
    aPos.needsUpdate = aFw.needsUpdate = aUp.needsUpdate = aWing.needsUpdate = true;
  };
  write();
  const update = (t, dt) => {
    if (dt > 0) { const sub = dt > 0.04 ? 2 : 1; for (let s = 0; s < sub; s++) for (const f of flocks) f.step(dt / sub, t - dt + (s + 1) * dt / sub, env); }
    write();
  };
  // centre of a flock (the trailer has a shot that follows one)
  const centre = (k, out) => { const f = flocks[k]; let x = 0, y = 0, z = 0; for (let i = 0; i < f.n; i++) { x += f.p[i * 3]; y += f.p[i * 3 + 1]; z += f.p[i * 3 + 2]; } out[0] = x / f.n; out[1] = y / f.n; out[2] = z / f.n; return out; };
  const goal = (k, t, out) => { const g = flocks[k].cfg.path(t); out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; return out; };
  return { update, centre, goal };
}

// ---- a few leaves drifting down from the big tree ---------------------------------------------
export function buildFallingLeaves(scene, ground) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  x.translate(32, 32); x.rotate(0.5);
  const gr = x.createLinearGradient(-20, 0, 20, 0); gr.addColorStop(0, '#b4521a'); gr.addColorStop(0.5, '#e08a2c'); gr.addColorStop(1, '#c9661f');
  x.fillStyle = gr; x.beginPath(); x.moveTo(-26, 0); x.quadraticCurveTo(-6, -17, 26, 0); x.quadraticCurveTo(-6, 17, -26, 0); x.fill();
  x.strokeStyle = 'rgba(90,40,10,.7)'; x.lineWidth = 1.2; x.beginPath(); x.moveTo(-24, 0); x.lineTo(24, 0); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const mat = patch(new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.7, emissive: 0x2a1204, emissiveIntensity: 1 }));
  const N = 26, im = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.11, 0.11), mat, N), r = mulberry(31), d = new THREE.Object3D();
  const L = []; for (let i = 0; i < N; i++) L.push({ x: 8 + r() * 15, z: -14 - r() * 18, h: 6 + r() * 9, sp: 0.55 + r() * 0.6, ph: r() * 100, sw: 0.4 + r() * 0.9, rs: 0.5 + r() * 1.1 });
  im.frustumCulled = false; im.castShadow = false; scene.add(im);
  return (time) => {
    for (let i = 0; i < N; i++) {
      const l = L[i], T = (l.h + 2) / l.sp, tt = ((time + l.ph) % T), y = l.h - tt * l.sp;
      d.position.set(l.x + Math.sin(tt * l.sw + l.ph) * 0.8 + tt * 0.35, ground + Math.max(y, 0.02), l.z + Math.cos(tt * l.sw * 0.7 + l.ph) * 0.6);
      if (y > 0.02) d.rotation.set(tt * l.rs, tt * l.rs * 0.7 + l.ph, tt * l.rs * 1.3); else d.rotation.set(-Math.PI / 2, 0, l.ph);
      d.updateMatrix(); im.setMatrixAt(i, d.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
  };
}

// gust strength 0..1 over world time: shared by the blown leaves and the wind in the ambience
export const gustAt = (t) => Math.min(1, Math.max(0, 0.5 + 0.55 * Math.sin(t * 0.37) + 0.3 * Math.sin(t * 0.93 + 1.7)));

// ---- autumn leaves blown across the ground in gusts, 0-3 m up, always around whatever the camera is looking at ----
export function buildWindLeaves(scene, heightAt) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  x.translate(32, 32); x.rotate(0.5);
  const gr = x.createLinearGradient(-20, 0, 20, 0); gr.addColorStop(0, '#a8461a'); gr.addColorStop(0.5, '#e08a2c'); gr.addColorStop(1, '#c25a1e');
  x.fillStyle = gr; x.beginPath(); x.moveTo(-27, 0); x.quadraticCurveTo(-6, -18, 27, 0); x.quadraticCurveTo(-6, 18, -27, 0); x.fill();
  x.strokeStyle = 'rgba(90,40,10,.7)'; x.lineWidth = 1.2; x.beginPath(); x.moveTo(-25, 0); x.lineTo(25, 0); x.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = patch(new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.75, alphaToCoverage: true, emissive: 0x24100a, emissiveIntensity: 1 }), (s) => {
    // a leaf brushing past the lens fades out instead of being cut by the near plane
    s.fragmentShader = s.fragmentShader.replace('#include <alphatest_fragment>', 'diffuseColor.a *= smoothstep(0.62, 1.5, length(vViewPosition));\n#include <alphatest_fragment>');
  });
  const N = 160, im = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.62), mat, N), r = mulberry(913), d = new THREE.Object3D(), col = new THREE.Color();
  const PAL = [[1.0, 0.55, 0.22], [0.85, 0.36, 0.12], [1.05, 0.75, 0.30], [0.70, 0.28, 0.10], [0.95, 0.62, 0.25]];
  const L = [];
  for (let i = 0; i < N; i++) {
    L.push({ ox: (r() - 0.5), oz: (r() - 0.5), h: 0.9 + Math.pow(r(), 0.8) * 3.4, size: 0.08 + Math.pow(r(), 1.6) * 0.2, th: r(), ph: r() * 100, sp: 0.75 + r() * 0.5, ax: r() * 6.28, rs: 2 + r() * 5, x: 0, z: 0, init: false });
    const p = PAL[(r() * PAL.length) | 0], k = 0.8 + r() * 0.35; im.setColorAt(i, col.setRGB(p[0] * k, p[1] * k, p[2] * k));
  }
  im.frustumCulled = false; im.castShadow = false; im.receiveShadow = true; scene.add(im);
  const W = [0.94, 0.34], HALF = 9;                 // wind direction (same as the grass gust fronts), half size of the leaf box (m)
  return (t, dt, cam) => {
    // gusts: a slow envelope; a leaf is out only while the gust is stronger than its own threshold
    const g = gustAt(t);
    const wind = 3.0 + 8.5 * g;
    // the box sits on the ground in front of the camera, so the leaves cross every shot
    const e = cam.matrixWorld.elements, fx = -e[8], fz = -e[10], fl = Math.hypot(fx, fz) || 1;
    const cx = cam.position.x + fx / fl * (HALF - 1), cz = cam.position.z + fz / fl * (HALF - 1);
    for (let i = 0; i < N; i++) {
      const l = L[i];
      if (!l.init) { l.x = cx + l.ox * 2 * HALF; l.z = cz + l.oz * 2 * HALF; l.init = true; }
      const gust = l.sp * wind * (0.8 + 0.4 * Math.sin(t * 1.3 + l.ph));
      l.x += (W[0] * gust + 1.1 * Math.sin(t * 1.7 + l.ph)) * dt; l.z += (W[1] * gust + 1.1 * Math.cos(t * 1.3 + l.ph * 1.3)) * dt;
      // wrap round the box: a leaf leaving downwind comes back in upwind
      let dx = l.x - cx, dz = l.z - cz;
      if (Math.abs(dx) > HALF || Math.abs(dz) > HALF) { dx = ((dx + HALF) % (2 * HALF) + 2 * HALF) % (2 * HALF) - HALF; dz = ((dz + HALF) % (2 * HALF) + 2 * HALF) % (2 * HALF) - HALF; l.x = cx + dx; l.z = cz + dz; l.h = 0.9 + Math.pow(r(), 0.8) * 3.4; }
      const vis = Math.min(1, Math.max(0, (g - l.th * 0.85) * 4));
      const y = heightAt(l.x, l.z) + l.h * (0.75 + 0.25 * Math.sin(t * 0.9 + l.ph)) + 0.25 * Math.sin(t * 2.3 + l.ph * 2.0);
      d.position.set(l.x, y, l.z);
      const a = t * l.rs * (0.4 + g);
      d.rotation.set(a + l.ax, a * 0.7 + l.ph, a * 1.3);
      d.scale.setScalar(l.size * vis + 1e-4);
      d.updateMatrix(); im.setMatrixAt(i, d.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
  };
}
