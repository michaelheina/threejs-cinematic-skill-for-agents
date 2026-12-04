import * as THREE from 'three';
import * as A from './assets.js';
import { U } from './core.js';
import { buildTerrain, buildRocks, heightAt, TOWER, GLOBE } from './terrain.js';
import { buildTower, buildGlobe } from './tower.js';
import { buildFlora } from './flora.js';
import { buildBirds, buildFallingLeaves, buildWindLeaves } from './fauna.js';
import { buildHoverbike } from './hoverbike.js';
import { buildRoadside } from './ground.js';
import { buildDustDevil } from './devil.js';

async function loadTex(renderer, uri, srgb) {
  const t = await new THREE.TextureLoader().loadAsync(uri);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}
function meanLuma(img) {
  const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 16, 16);
  const d = x.getImageData(0, 0, 16, 16).data; let s = 0;
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  for (let i = 0; i < d.length; i += 4) s += (lin(d[i]) + lin(d[i + 1]) + lin(d[i + 2])) / 3;
  return s / 256;
}

export async function buildWorld(scene, renderer, Q, t0) {
  const tStart = performance.now();
  const [leafA, leafB, barkC, barkN, dirtC, dirtN] = await Promise.all([
    loadTex(renderer, A.leafA, true), loadTex(renderer, A.leafB, true), loadTex(renderer, A.barkC, true), loadTex(renderer, A.barkN, false), loadTex(renderer, A.dirtC, true), loadTex(renderer, A.dirtN, false)]);
  leafA.wrapS = leafA.wrapT = leafB.wrapS = leafB.wrapT = THREE.ClampToEdgeWrapping;
  const tex = { leafA, leafB, barkC, barkN, dirtC, dirtN, dirtMean: meanLuma(dirtC.image) };
  const only = Q.get('only');
  const want = (k) => !only || only.split(',').includes(k);

  let terrain = null;
  if (want('terrain')) { terrain = buildTerrain(tex, U.uSunDir.value); scene.add(terrain); }
  if (want('rocks')) buildRocks(scene);
  let tower = null;
  const towerY = heightAt(TOWER.x, TOWER.z) + 12.4;
  if (want('tower')) {
    tower = buildTower(); tower.position.set(TOWER.x, towerY, TOWER.z); scene.add(tower);
    const globe = buildGlobe(); globe.position.set(GLOBE.x, heightAt(GLOBE.x, GLOBE.z) - 0.6, GLOBE.z); scene.add(globe);
  }
  let info = {};
  if (want('flora')) info = buildFlora(scene, tex, Q, terrain ? terrain.userData.occ : null);
  let birds = null, leaves = null, blown = null;
  const env = { tower: { x: TOWER.x, y: towerY, z: TOWER.z }, cam: { x: 0, y: 2.6, z: 0 }, heightAt };
  if (want('fauna')) { birds = buildBirds(scene, env, t0); leaves = buildFallingLeaves(scene, heightAt(17, -24)); blown = buildWindLeaves(scene, heightAt); }
  const hover = want('bike') ? buildHoverbike(scene, heightAt) : null;
  if (want('bike') && want('roadside')) info.roadside = buildRoadside(scene, heightAt);
  const devil = want('devil') ? buildDustDevil(scene, heightAt, { base: [Number(Q.get('devx') || -450), Number(Q.get('devz') || 250)], height: Number(Q.get('devh') || 150), width: Number(Q.get('devw') || 30) }) : null;
  info.buildMs = Math.round(performance.now() - tStart);
  window.__info = info;
  return {
    heightAt,
    // `avoid` is the point the flocks keep clear of (the camera in free mode, the home viewpoint in the trailer)
    update(t, dt, avoid, camera) {
      if (leaves) leaves(t);
      if (devil) devil(t);
      if (blown && camera) blown(t, dt, camera);
      if (birds) { env.cam.x = avoid.x; env.cam.y = avoid.y; env.cam.z = avoid.z; birds.update(t, dt); }
    },
    bike(T, visible) { return hover ? hover(T, visible) : null; },
    flockCentre(k, out) { return birds ? birds.centre(k, out) : out; },
    flockGoal(k, t, out) { return birds ? birds.goal(k, t, out) : out; },
    tower: { x: TOWER.x, y: towerY, z: TOWER.z }, globe: { x: GLOBE.x, y: heightAt(GLOBE.x, GLOBE.z), z: GLOBE.z },
  };
}
