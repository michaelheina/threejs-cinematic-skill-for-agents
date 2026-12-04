// Close-range ground detail along the hoverbike's road: pebbles and flat stones, a few cracked slabs of crust and dry
// thorn bushes, so the chase reads as a real surface rushing under the lens rather than a texture.
import * as THREE from 'three';
import { patch, mulberry } from './core.js';
import { bikeAt } from './hoverbike.js';

export function buildRoadside(scene, heightAt, { t0 = 6.5, t1 = 13.5, count = 5200 } = {}) {
  const R = mulberry(9917), d = new THREE.Object3D(), st = {};
  // pebbles: squashed, jittered icosahedra
  const pg = new THREE.IcosahedronGeometry(0.5, 1), pp = pg.attributes.position;
  for (let i = 0; i < pp.count; i++) { const k = 0.78 + 0.44 * R(); pp.setXYZ(i, pp.getX(i) * k, pp.getY(i) * k * 0.55, pp.getZ(i) * k); }
  pg.computeVertexNormals();
  const pm = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }));
  const peb = new THREE.InstancedMesh(pg, pm, count), col = new THREE.Color();
  let n = 0;
  for (let i = 0; i < count; i++) {
    bikeAt(t0 + (t1 - t0) * R(), heightAt, st);
    const side = (R() - 0.5) * 2, off = Math.sign(side) * (0.6 + Math.abs(side) ** 1.6 * 14), sx = -st.dz / Math.hypot(st.dx, st.dz), sz = st.dx / Math.hypot(st.dx, st.dz);
    const x = st.x + sx * off + (R() - 0.5) * 3, z = st.z + sz * off + (R() - 0.5) * 3;
    const s = R() < 0.9 ? 0.03 + R() * 0.07 : 0.12 + R() * 0.22;
    d.position.set(x, heightAt(x, z) - s * 0.12, z); d.rotation.set((R() - 0.5) * 0.4, R() * 6.28, (R() - 0.5) * 0.4); d.scale.set(s, s, s * (0.7 + R() * 0.6)); d.updateMatrix();
    peb.setMatrixAt(n, d.matrix);
    const g = 0.36 + R() * 0.22, w = R(); peb.setColorAt(n, col.setRGB(g * (1.02 + 0.1 * w), g * (0.93 + 0.04 * w), g * (0.80 - 0.05 * w))); n++;
  }
  peb.count = n; peb.receiveShadow = true; peb.frustumCulled = false; scene.add(peb);
  // dry thorn bushes: thin dark twigs in a loose dome
  const twigs = [], tw = new THREE.CylinderGeometry(0.008, 0.016, 1, 4); tw.translate(0, 0.5, 0);
  const bushGeo = (() => {
    const parts = [];
    for (let i = 0; i < 64; i++) {
      const g = tw.clone(), a = R() * 6.28, e = 0.25 + R() * 1.1, L = 0.35 + R() * 0.55;
      g.scale(1, L, 1); g.rotateZ(Math.cos(a) * (Math.PI / 2 - e)); g.rotateX(Math.sin(a) * (Math.PI / 2 - e)); parts.push(g);
    }
    let cnt = 0; for (const g of parts) cnt += g.attributes.position.count;
    const pos = new Float32Array(cnt * 3), nor = new Float32Array(cnt * 3), idx = []; let o = 0;
    for (const g of parts) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); for (const k of g.index.array) idx.push(k + o); o += g.attributes.position.count; }
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); bg.setIndex(idx); return bg;
  })();
  const NB = 620, bush = new THREE.InstancedMesh(bushGeo, patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 })), NB), bc = new THREE.Color();   // v3.7: scrub dotted over the whole plain
  for (let i = 0; i < NB; i++) {
    bikeAt(t0 - 2 + (t1 - t0 + 2) * R(), heightAt, st);
    const side = R() < 0.5 ? -1 : 1, off = side * (3 + (i < 140 ? R() * 22 : 22 + R() ** 1.3 * 110)), sx = -st.dz / Math.hypot(st.dx, st.dz), sz = st.dx / Math.hypot(st.dx, st.dz);
    const x = st.x + sx * off, z = st.z + sz * off, s = 0.6 + R() * 0.9;
    d.position.set(x, heightAt(x, z) - 0.05, z); d.rotation.set(0, R() * 6.28, 0); d.scale.set(s, s * (0.7 + R() * 0.5), s); d.updateMatrix(); bush.setMatrixAt(i, d.matrix);
    const v = R(); bush.setColorAt(i, bc.setRGB(0.29 + 0.08 * v, 0.23 + 0.07 * v + 0.03 * R(), 0.16 + 0.04 * v));   // dry brown to grey-olive
  }
  bush.castShadow = true; bush.receiveShadow = true; bush.frustumCulled = false; scene.add(bush);
  return { pebbles: n, bushes: NB };
}
