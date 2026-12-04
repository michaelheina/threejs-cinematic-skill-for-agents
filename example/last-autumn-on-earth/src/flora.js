import * as THREE from 'three';
import { Tree } from '../node_modules/@dgreenheck/ez-tree/src/lib/tree.js';
import { loadPreset } from '../node_modules/@dgreenheck/ez-tree/src/lib/presets/index.js';
import { patch, rep, mulberry, smooth, U } from './core.js';
import { heightAt, TOWER, GLOBE, fbm } from './terrain.js';
import { ATMO } from './glsl.js';

// ---------------------------------------------------------------------------------
// Foliage material: alpha-to-coverage cards, crown-normal shading, back-lit translucency,
// and wind that arrives as gust fronts travelling across the landscape.
// ---------------------------------------------------------------------------------
function foliage({ map, autumn = false, flutter = 1, trunkSway = 1, trans = 0.55, alphaTest = 0.42, rough = 0.6, lean = 0 }) {
  const m = new THREE.MeshStandardMaterial({ map, alphaTest, side: THREE.DoubleSide, roughness: rough, metalness: 0, alphaToCoverage: true });
  const u = { uFol: { value: new THREE.Vector4(flutter, trunkSway, trans, autumn ? 1 : 0) }, uFol2: { value: new THREE.Vector4(lean, 0, 0, 0) }, uSunW: U.uSunDir };
  patch(m, (s) => {
    let v = s.vertexShader;
    v = rep(v, '#include <common>', '#include <common>\nuniform float uTime; uniform vec4 uFol, uFol2; uniform vec3 uSunW; varying float vLeafR, vLeafR2, vCrown; varying vec4 vClump; attribute float aAO; attribute vec3 aCP, aExt; varying float vAO; vec3 fWind;');
    v = rep(v, '#include <begin_vertex>', /* glsl */`#include <begin_vertex>
      vAO = aAO;
      {
        #ifdef USE_INSTANCING
          vec3 io = instanceMatrix[3].xyz; float hRel = max((instanceMatrix * vec4(position, 1.0)).y - io.y, 0.0);
        #else
          vec3 io = vec3(0.0); float hRel = max(position.y, 0.0);
        #endif
        float ph = dot(io, vec3(0.37, 0.11, 0.53)) + dot(floor(position*3.0), vec3(0.7, 1.3, 0.5));
        vLeafR = fract(sin(dot(floor(position*2.0) + io.xz.xyx*0.1, vec3(12.9898, 78.233, 37.719)))*43758.5453);
        vLeafR2 = fract(sin(dot(floor(position*9.0) + io.zxz*0.37, vec3(39.346, 11.135, 83.155)))*24634.6345);   // per leaf
        // light reaching this leaf through the rest of the crown: path length toward the sun through the crown ellipsoid
        // (in the tree's own frame), so leaves on the shaded side and deep inside go dark and the sunlit shell glows
        vCrown = 1.0; if (aExt.x <= 0.0) vLeafR2 = -1.0;
        vClump = vec4(aCP, fract(sin(dot(io.xz, vec2(12.9898, 78.233)))*43758.5453));
        if (aExt.x > 0.0) {
          #ifdef USE_INSTANCING
            vec3 Ls = normalize(transpose(mat3(instanceMatrix)) * uSunW);
          #else
            vec3 Ls = uSunW;
          #endif
          vec3 dd = Ls / aExt; float qa = dot(dd, dd), qb = dot(aCP, dd), qc = dot(aCP, aCP) - 1.0, disc = qb*qb - qa*qc;
          float tl = disc > 0.0 ? max((-qb + sqrt(disc))/qa, 0.0)*sqrt(qa) : 0.0;     // crown radii of foliage between leaf and sun
          vCrown = mix(0.24, 1.0, exp(-2.0*tl));
        }
        // gust front: a wave moving downwind at ~15 m/s, broken up sideways
        vec2 W = vec2(0.94, 0.34);
        float wave = dot(io.xz, W)*0.055 - uTime*0.85;
        float gust = 0.28 + 0.72*(0.5 + 0.5*sin(wave)) * (0.6 + 0.4*sin(wave*0.37 + 1.3 + dot(io.xz, vec2(-0.34, 0.94))*0.021));
        float slow = sin(uTime*0.9 + io.x*0.2 + io.z*0.13) + 0.5*sin(uTime*1.7 + io.z*0.31);
        float fd = 1.0 - 0.8*smoothstep(14.0, 70.0, distance(io, cameraPosition));     // far away, leaf flutter is smaller than a pixel and only shimmers
        float fast = (sin(uTime*3.3 + ph) + 0.5*sin(uTime*5.3 + ph*1.7)) * fd;
        transformed.x += 0.024*uv.y*fast*uFol.x*gust;
        transformed.z += 0.017*uv.y*fast*uFol.x*gust*cos(ph);
        transformed.y += 0.011*uv.y*fast*uFol.x*gust*sin(ph*1.3);
        float bend = uFol.y*hRel*(0.0050*gust + 0.0030*slow*gust) + uFol2.x*uv.y*uv.y*(0.75*gust + 0.07*fast*gust);
        fWind = vec3(W.x*bend, -abs(bend)*0.20*step(0.001, uFol2.x), W.y*bend);
      }`);
    v = rep(v, '#include <project_vertex>', /* glsl */`
      vec4 mvPosition = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        mvPosition = instanceMatrix * mvPosition;
      #endif
      mvPosition.xyz += fWind;
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;`);
    s.vertexShader = v;
    let f = s.fragmentShader;
    f = rep(f, '#include <common>', '#include <common>\nuniform vec4 uFol; varying float vLeafR, vLeafR2, vCrown; varying vec4 vClump; varying float vAO;\n'
      + 'float fh3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7)))*43758.5453); }\n'
      + 'float fn3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);\n'
      + '  return mix(mix(mix(fh3(i), fh3(i + vec3(1,0,0)), f.x), mix(fh3(i + vec3(0,1,0)), fh3(i + vec3(1,1,0)), f.x), f.y),\n'
      + '             mix(mix(fh3(i + vec3(0,0,1)), fh3(i + vec3(1,0,1)), f.x), mix(fh3(i + vec3(0,1,1)), fh3(i + vec3(1,1,1)), f.x), f.y), f.z); }');
    f = rep(f, '#include <map_fragment>', /* glsl */`
      {
        vec4 tx = texture2D(map, vMapUv);
        float lum = dot(tx.rgb, vec3(0.3, 0.6, 0.1));
        if (uFol.w > 0.5) {
          float green = tx.g - max(tx.r, tx.b);
          vec3 aut = mix(vec3(0.20, 0.055, 0.012), vec3(0.95, 0.42, 0.10), smoothstep(0.01, 0.36, lum));
          tx.rgb = mix(tx.rgb, aut, smoothstep(-0.01, 0.05, green));
        } else {
          tx.rgb = pow(tx.rgb, vec3(1.0, 1.12, 1.0));
        }
        tx.rgb *= mix(vec3(0.80, 0.52, 0.36), vec3(1.14, 1.10, 0.96), vLeafR);
        if (vLeafR2 >= 0.0) {   // trees, not grass: no two leaves quite alike - some redder, some still yellow-green, some dry and brown
          float r = vLeafR2;
          vec3 sh = r < 0.20 ? vec3(1.0, 0.58, 0.50) : r < 0.44 ? vec3(1.02, 1.32, 1.10) : r < 0.56 ? vec3(0.62, 0.48, 0.38) : r < 0.64 ? vec3(0.80, 1.22, 0.62) : vec3(1.0);
          tx.rgb *= sh;
          tx.rgb *= 0.82 + 0.36*fract(r*7.13);                                        // leaf-to-leaf brightness
          tx.rgb = mix(tx.rgb, tx.rgb*vec3(0.62, 0.48, 0.36), smoothstep(0.82, 0.5, tx.a)*0.6);   // browned, curled edges
        }
        tx.rgb *= mix(0.32, 1.0, vAO);
        // keep coverage in the small mips: averaging thins blades and leaf edges into a sub-threshold haze that blinks
        // on and off as the camera moves; scaling alpha up by the mip level keeps their area (Golus' A2C trick)
        { vec2 ts = vec2(textureSize(map, 0)), dx = dFdx(vMapUv * ts), dy = dFdy(vMapUv * ts);
          float mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
          tx.a *= 1.0 + mip * 0.28; }
        tx.a *= smoothstep(0.62, 1.9, length(vViewPosition));   // blades and leaves right at the lens fade out instead of being sliced by the near plane
        if (vLeafR2 >= 0.0) {   // crowns as clouds of leaves at the limb ends, sky and dark limbs between (not one ball)
          float cl = fn3(vClump.xyz*2.4 + vClump.w*17.0)*0.7 + fn3(vClump.xyz*5.1 + vClump.w*5.0)*0.3;
          float keep = smoothstep(0.30, 0.45, cl) * smoothstep(0.12, 0.40, length(vClump.xyz));
          tx.a *= keep;
        }
        diffuseColor *= tx;
      }`);
    f = rep(f, '#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
    f = rep(f, '#include <lights_fragment_end>', /* glsl */`#include <lights_fragment_end>
      {
        float fsh = 1.0;
        #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
          DirectionalLightShadow fls = directionalLightShadows[0];
          fsh = getShadow(directionalShadowMap[0], fls.shadowMapSize, fls.shadowIntensity, fls.shadowBias, fls.shadowRadius, vDirectionalShadowCoord[0]);
        #endif
        #if NUM_DIR_LIGHTS > 0
          vec3 fL = directionalLights[0].direction, fV = normalize(vViewPosition);
          float through = 0.30 + 0.70*pow(clamp(-dot(fV, fL), 0.0, 1.0), 2.0);
          float wrap = clamp(0.62 - 0.5*dot(normal, fL), 0.0, 1.0);
          totalEmissiveRadiance += diffuseColor.rgb * directionalLights[0].color * (uFol.z * through * wrap * fsh * 0.3183 * vAO);
        #endif
        reflectedLight.directDiffuse *= vCrown; reflectedLight.directSpecular *= vCrown;
        #if NUM_DIR_LIGHTS > 0
        if (vLeafR2 >= 0.0) {   // a leaf turned edge-on against the sun flashes: thin sheet, light just behind it
          vec3 gN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), sV = normalize(vViewPosition), sL = directionalLights[0].direction;
          float edge = pow(1.0 - abs(dot(gN, sV)), 4.0), back = pow(clamp(-dot(sV, sL), 0.0, 1.0), 6.0);
          totalEmissiveRadiance += diffuseColor.rgb*vec3(1.15, 1.0, 0.62)*directionalLights[0].color*(1.4*edge*back*fsh*vCrown);
        }
        #endif
        totalEmissiveRadiance *= mix(0.45, 1.0, vCrown);
        reflectedLight.indirectSpecular *= 0.35; reflectedLight.directSpecular *= 0.6;
        reflectedLight.indirectDiffuse *= mix(0.62, 1.0, vCrown);
        reflectedLight.indirectDiffuse *= mix(0.55, 1.0, vAO);
      }`);
    s.fragmentShader = f;
  }, u);
  return m;
}

function makeVariant(preset, seed, height, leaf, tweak) {
  const t = new Tree();
  t.options.copy(loadPreset(preset));
  t.options.seed = seed; t.options.bark.textured = false;
  if (leaf.count) t.options.leaves.count = leaf.count;
  if (leaf.size) t.options.leaves.size *= leaf.size;
  if (tweak) tweak(t.options);
  t.generate();
  const bg = t.branchesMesh.geometry, lg = t.leavesMesh.geometry;
  bg.computeBoundingBox(); lg.computeBoundingBox();
  const top = Math.max(bg.boundingBox.max.y, lg.boundingBox.max.y), s = height / top;
  bg.scale(s, s, s); lg.scale(s, s, s);
  // crown normals: mostly "puffy" (pointing away from the crown centre) with some of each card's own facing kept,
  // so the canopy shades as a volume but still breaks up at leaf scale
  lg.computeBoundingBox();
  const c = new THREE.Vector3(); lg.boundingBox.getCenter(c); c.y -= (lg.boundingBox.max.y - lg.boundingBox.min.y) * 0.18;
  const p = lg.attributes.position, n = lg.attributes.normal, v = new THREE.Vector3(), nc = new THREE.Vector3();
  const ext = new THREE.Vector3(); lg.boundingBox.getSize(ext).multiplyScalar(0.5); const ao = new Float32Array(p.count), cp = new Float32Array(p.count * 3), ex = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - c.x, p.getY(i) - c.y, p.getZ(i) - c.z);
    const rr = Math.sqrt((v.x / ext.x) ** 2 + (v.y / ext.y) ** 2 + (v.z / ext.z) ** 2);
    ao[i] = smooth(0.15, 0.95, rr) * (0.75 + 0.25 * smooth(-0.6, 0.5, v.y / ext.y));
    cp[i * 3] = v.x / ext.x; cp[i * 3 + 1] = v.y / ext.y; cp[i * 3 + 2] = v.z / ext.z; ex[i * 3] = ext.x; ex[i * 3 + 1] = ext.y; ex[i * 3 + 2] = ext.z;
    v.normalize(); v.y += 0.35; v.normalize();
    nc.set(n.getX(i), n.getY(i), n.getZ(i)); if (nc.dot(v) < 0) nc.negate();
    v.multiplyScalar(0.72).addScaledVector(nc, 0.28).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  lg.setAttribute('aAO', new THREE.BufferAttribute(ao, 1)); lg.setAttribute('aCP', new THREE.BufferAttribute(cp, 3)); lg.setAttribute('aExt', new THREE.BufferAttribute(ex, 3));
  lg.computeBoundingSphere(); bg.computeBoundingSphere();
  t.branchesMesh.material.dispose(); t.leavesMesh.material.dispose();
  return { bg, lg, height, rad: Math.max(ext.x, ext.z), quads: p.count / 4 };
}

function canvasTex(c) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
function grassTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'), r = mulberry(5);
  for (let i = 0; i < 95; i++) {
    const bx = 128 + (r() - 0.5) * 120, lean = (r() - 0.5) * 150 + (bx - 128) * 0.9, h = 110 + r() * 140, w = 1.3 + r() * 2.4;
    const g = x.createLinearGradient(0, 256, 0, 256 - h);
    const k = 0.8 + r() * 0.35;
    g.addColorStop(0, `rgb(${110 * k | 0},${86 * k | 0},${46 * k | 0})`); g.addColorStop(0.5, `rgb(${188 * k | 0},${150 * k | 0},${84 * k | 0})`); g.addColorStop(1, `rgb(${226 * k | 0},${196 * k | 0},${130 * k | 0})`);
    x.strokeStyle = g; x.lineWidth = w; x.lineCap = 'round';
    x.beginPath(); x.moveTo(bx, 258); x.quadraticCurveTo(bx + lean * 0.25, 256 - h * 0.6, bx + lean, 256 - h); x.stroke();
    if (r() < 0.3) { x.lineWidth = w * 1.9; x.beginPath(); x.moveTo(bx + lean * 0.9, 256 - h * 0.93); x.lineTo(bx + lean, 256 - h); x.stroke(); }
  }
  return canvasTex(c);
}
// tall, sparse stalks with seed heads (second grass type)
function seedGrassTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'), r = mulberry(19);
  for (let i = 0; i < 26; i++) {
    const bx = 128 + (r() - 0.5) * 70, lean = (r() - 0.5) * 120, h = 150 + r() * 100, tx = bx + lean, ty = 256 - h;
    const k = 0.85 + r() * 0.3;
    x.strokeStyle = `rgb(${190 * k | 0},${158 * k | 0},${98 * k | 0})`; x.lineWidth = 1.5 + r() * 0.9; x.lineCap = 'round';
    x.beginPath(); x.moveTo(bx, 258); x.quadraticCurveTo(bx + lean * 0.2, 256 - h * 0.6, tx, ty); x.stroke();
    // seed head: a few short strokes fanning from the tip
    x.strokeStyle = `rgb(${226 * k | 0},${200 * k | 0},${146 * k | 0})`; x.lineWidth = 2.6;
    const a0 = Math.atan2(-h * 0.4, lean * 0.8);
    for (let s = 0; s < 6; s++) { const a = a0 + (r() - 0.5) * 0.9, l = 9 + r() * 12, o = r() * 16; x.beginPath(); x.moveTo(tx - Math.cos(a0) * o, ty - Math.sin(a0) * o); x.lineTo(tx - Math.cos(a0) * o + Math.cos(a) * l, ty - Math.sin(a0) * o + Math.sin(a) * l); x.stroke(); }
  }
  return canvasTex(c);
}
function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  x.translate(32, 32); x.rotate(0.5);
  const gr = x.createLinearGradient(-20, 0, 20, 0); gr.addColorStop(0, '#b4521a'); gr.addColorStop(0.5, '#e08a2c'); gr.addColorStop(1, '#c9661f');
  x.fillStyle = gr; x.beginPath(); x.moveTo(-26, 0); x.quadraticCurveTo(-6, -17, 26, 0); x.quadraticCurveTo(-6, 17, -26, 0); x.fill();
  x.strokeStyle = 'rgba(90,40,10,.7)'; x.lineWidth = 1.2; x.beginPath(); x.moveTo(-24, 0); x.lineTo(24, 0); x.stroke();
  return canvasTex(c);
}

// Top-down maps of shade under plants: contact shade for all of them, plus a stretched fake cast shadow for
// those standing outside the real shadow map (this is what stops distant shrubs from looking pasted on).
function occlusionMap(plants, sunDir, cx, cz, size, res) {
  const c = document.createElement('canvas'); c.width = c.height = res;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, res, res); g.globalCompositeOperation = 'lighter';
  const k = res / size, sx = -sunDir.x, sz = -sunDir.z, sl = Math.hypot(sx, sz), tanE = sunDir.y / sl;
  for (const p of plants) {
    const px = (p.x - cx) * k + res / 2, py = (p.z - cz) * k + res / 2;
    if (px < -60 || py < -60 || px > res + 60 || py > res + 60) continue;
    const r = Math.max(1.5, p.r * 1.3 * k);
    let gr = g.createRadialGradient(px, py, 0, px, py, r);
    gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.28)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, 6.2832); g.fill();
    if (p.cast) {
      const len = p.h * 0.8 / tanE;
      g.save(); g.translate(px + sx / sl * len * 0.55 * k, py + sz / sl * len * 0.55 * k); g.rotate(Math.atan2(sz, sx));
      g.scale(Math.max(1.5, (len * 0.6 + p.r * 0.5) * k), Math.max(1.2, p.r * 0.85 * k));
      gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, 'rgba(255,255,255,0.62)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.36)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, 6.2832); g.fill(); g.restore();
    }
  }
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4;
  return t;
}

const PAL = [[1.00, 0.44, 0.10], [0.84, 0.27, 0.06], [1.05, 0.68, 0.16], [1.02, 0.52, 0.16], [0.70, 0.22, 0.05], [1.0, 0.82, 0.26], [0.92, 0.36, 0.08], [0.78, 0.60, 0.17], [0.60, 0.17, 0.045]];

export function buildFlora(scene, tex, Q, occ) {
  const rng = mulberry(4242), d = new THREE.Object3D(), col = new THREE.Color();
  const dens = Q.has('flora') ? parseFloat(Q.get('flora')) : 1;
  const V = [
    makeVariant('Oak Large', 11, 16.5, { count: 46, size: 0.56 }),
    makeVariant('Ash Medium', 23, 10.5, { count: 21, size: 0.88 }),
    makeVariant('Oak Medium', 37, 8.5, { count: 21, size: 0.88 }),
    makeVariant('Bush 1', 41, 3.6, { count: 12, size: 1.2 }),
    makeVariant('Bush 2', 53, 3.0, { count: 9, size: 1.2 }),
    makeVariant('Bush 2', 67, 3.0, { count: 2, size: 2.6 }),
    makeVariant('Oak Medium', 71, 9.0, { count: 2, size: 2.7 }),      // distant tree: a few large cards
  ];
  const lists = V.map(() => []), plants = [];
  const inShadowMap = (x, z) => Math.abs(x - 20) < 138 && Math.abs(z + 90) < 138;
  const put = (vi, x, z, s, tint, ry = rng() * 6.283, sink = 0.12, mul = 1) => {
    d.position.set(x, heightAt(x, z) - sink * s, z); d.rotation.set((rng() - 0.5) * 0.10, ry, (rng() - 0.5) * 0.10); d.scale.setScalar(s); d.updateMatrix();
    const pc = PAL[tint ?? ((rng() * PAL.length) | 0)], k = (0.82 + rng() * 0.3) * mul;
    lists[vi].push({ m: d.matrix.clone(), c: [pc[0] * k, pc[1] * k, pc[2] * k] });
    plants.push({ x, z, r: V[vi].rad * s, h: V[vi].height * s, vi, cast: !inShadowMap(x, z) });
  };
  const pathX = (z) => { const pz = -z; return 2.6 + 4.2 * Math.sin(pz * 0.043 + 0.6) + 2.0 * Math.sin(pz * 0.11 + 2.0) + pz * 0.115; };
  const ok = (x, z, clear = 2.5) => Math.abs(x - pathX(z)) > clear || z < -125;

  // hero tree, camera right
  put(0, 17.0, -24.0, 0.86, 0, 2.2, 0.02);
  put(0, 40, -52, 0.9, 4, 0.7, 0.02);
  // tree wall on the right
  for (const [x, z, s, vi] of [[20, -27, 1.15, 1], [27, -46, 1.2, 2], [17.5, -49, 1.0, 1], [38, -63, 1.25, 1], [46, -86, 1.3, 2], [57, -72, 1.35, 1], [25, -68, 1.05, 2], [62, -104, 1.3, 1], [72, -128, 1.4, 2], [50, -118, 1.1, 1], [44, -48, 1.2, 2], [66, -52, 1.4, 1], [84, -90, 1.5, 1]]) put(vi, x, z, s);
  // mid-ground thicket below the saucer
  for (let i = 0; i < 26 * dens; i++) { const x = 13 + (rng() - 0.5) * 52, z = -62 + (rng() - 0.5) * 44; if (ok(x, z) && Math.hypot(x - GLOBE.x, z - GLOBE.z) > 14) put(rng() < 0.3 ? 2 : (rng() < 0.6 ? 3 : 4), x, z, 0.8 + rng() * 0.7); }
  // ring of scrub around the tower hill (camera-facing half)
  for (let i = 0; i < 46 * dens; i++) { const a = (-150 + rng() * 210) * Math.PI / 180, r = 42 + rng() * 26; const x = TOWER.x + Math.sin(a) * r, z = TOWER.z + Math.cos(a) * r; put(rng() < 0.45 ? 3 : 4, x, z, 0.75 + rng() * 0.8); }
  // scattered shrubs on the left slope
  for (let i = 0; i < 80 * dens; i++) {
    const x = -124 + rng() * 124, z = -24 - rng() * rng() * 215;
    if (Math.hypot(x - GLOBE.x, z - GLOBE.z) < 11 || !ok(x, z)) continue;
    put(rng() < 0.25 ? 3 : 4, x, z, 0.55 + rng() * 0.9);
  }
  // small golden shrubs in the foreground
  for (let i = 0; i < 46 * dens; i++) { const x = -34 + rng() * 60, z = -11 - rng() * 44; if (ok(x, z, 2.2) && Math.hypot(x - 17, z + 24) > 3) put(rng() < 0.5 ? 4 : 5, x, z, 0.28 + rng() * 0.36, rng() < 0.6 ? 2 : 5); }
  // beyond the shadow map: trees in loose groups across the valley (big enough to read as trees, with painted shadows),
  // and scrub only out to where a shrub is still more than a speck
  for (let i = 0; i < 46 * dens; i++) {
    const a = (-76 + rng() * 90) * Math.PI / 180, r = 170 + Math.pow(rng(), 1.25) * 1250, cx = Math.sin(a) * r, cz = -Math.cos(a) * r;
    if (fbm(cx * 0.004 + 2, cz * 0.004, 2) < -0.05) continue;
    const n = 1 + ((rng() * rng() * 6) | 0);
    for (let k = 0; k < n; k++) {
      const x = cx + (rng() - 0.5) * 46, z = cz + (rng() - 0.5) * 46;
      if (inShadowMap(x, z)) continue;
      put(6, x, z, (1.0 + rng() * 1.0) * (1 + r * 0.00035), rng() < 0.4 ? 4 : (rng() < 0.5 ? 8 : 7), rng() * 6.283, 0.06, 0.50 + rng() * 0.25);
    }
  }
  for (let i = 0; i < 420 * dens; i++) {
    const a = (-78 + rng() * 98) * Math.PI / 180, r = 150 + Math.pow(rng(), 1.3) * 330, x = Math.sin(a) * r, z = -Math.cos(a) * r;
    if (inShadowMap(x, z) || fbm(x * 0.008 + 4, z * 0.008, 2) + 0.5 * fbm(x * 0.03, z * 0.03 + 9, 2) < 0.04) continue;
    put(rng() < 0.5 ? 4 : 5, x, z, 0.7 + rng() * 1.0, rng() < 0.35 ? 4 : undefined, rng() * 6.283, 0.12, 0.55 + rng() * 0.3);
  }

  // a loose ring of full trees all round the tower (inside the trailer's orbits, clear of the view line and the globe)
  const rT = mulberry(777);
  for (let i = 0, n = 0; i < 80 && n < 12 * dens; i++) {
    const a = rT() * 360, r = 52 + rT() * 24;
    if (Math.abs(((a + 180) % 360) - 180) < 24) continue;
    const x = TOWER.x + Math.sin(a * Math.PI / 180) * r, z = TOWER.z + Math.cos(a * Math.PI / 180) * r;
    if (Math.hypot(x - GLOBE.x, z - GLOBE.z) < 22 || !ok(x, z, 4)) continue;
    if (plants.some((p) => p.vi < 3 && Math.hypot(p.x - x, p.z - z) < 11)) continue;
    put(rT() < 0.2 ? 0 : (rT() < 0.5 ? 1 : 2), x, z, 0.8 + rT() * 0.45); n++;
  }

  // shade maps for the terrain
  const sunDir = U.uSunDir.value;
  if (occ) {
    occ.tOccN.value = occlusionMap(plants, sunDir, 15, -105, 440, 1024); occ.uOccN.value.set(15, -105, 440);
    occ.tOccF.value = occlusionMap(plants, sunDir, -350, -900, 3400, 1024); occ.uOccF.value.set(-350, -900, 3400);
  }
  const shadeAt = (x, z) => { let s = 0; for (const p of plants) { const dx = x - p.x, dz = z - p.z, r = p.r * 1.3, q = dx * dx + dz * dz; if (q < r * r) s += 0.55 * (1 - Math.sqrt(q) / r); } return Math.min(1, s); };

  const bark = patch(new THREE.MeshStandardMaterial({ map: tex.barkC, normalMap: tex.barkN, roughness: 0.93, color: 0x6e6257 }));
  const leafA = foliage({ map: tex.leafA }), leafB = foliage({ map: tex.leafB, autumn: true });
  const depthA = new THREE.MeshDepthMaterial({ map: tex.leafA, alphaTest: 0.42, side: THREE.DoubleSide }), depthB = new THREE.MeshDepthMaterial({ map: tex.leafB, alphaTest: 0.42, side: THREE.DoubleSide });
  let quads = 0;
  V.forEach((v, vi) => {
    const L = lists[vi]; if (!L.length) return;
    const useB = vi === 2 || vi === 3 || vi === 6;
    const lm = new THREE.InstancedMesh(v.lg, useB ? leafB : leafA, L.length);
    L.forEach((o, j) => { lm.setMatrixAt(j, o.m); lm.setColorAt(j, col.setRGB(o.c[0], o.c[1], o.c[2])); });
    lm.customDepthMaterial = useB ? depthB : depthA;
    lm.castShadow = vi < 5; lm.receiveShadow = true; lm.frustumCulled = false; scene.add(lm);
    quads += v.quads * L.length;
    if (vi !== 5) {
      const bm = new THREE.InstancedMesh(v.bg, bark, L.length);
      L.forEach((o, j) => bm.setMatrixAt(j, o.m));
      bm.castShadow = vi < 4; bm.receiveShadow = true; bm.frustumCulled = false; scene.add(bm);
    }
  });

  // crossed-card geometry shared by both grass types
  const cross = (() => {
    const quad = new THREE.PlaneGeometry(1, 1, 1, 2); quad.translate(0, 0.5, 0);
    const q2 = quad.clone().rotateY(Math.PI / 2 * 0.9);
    const pos = [...quad.attributes.position.array, ...q2.attributes.position.array], uv = [...quad.attributes.uv.array, ...q2.attributes.uv.array];
    const idx = [...quad.index.array, ...Array.from(q2.index.array, (i) => i + quad.attributes.position.count)];
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); gg.setIndex(idx);
    const nn = new Float32Array(pos.length); for (let i = 0; i < nn.length; i += 3) nn[i + 1] = 1;
    gg.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
    gg.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(pos.length / 3).fill(1), 1));
    return gg;
  })();
  const scatterGrass = (N, mat, sizeFn, keep) => {
    const gm = new THREE.InstancedMesh(cross, mat, N);
    let n = 0, guard = 0;
    while (n < N && guard++ < N * 14) {
      const r = 9 + Math.pow(rng(), 1.5) * 125, a = (-62 + rng() * 112) * Math.PI / 180, x = Math.sin(a) * r, z = -Math.cos(a) * r;
      if (Math.abs(x - pathX(z)) < 1.5 && z > -120) continue;
      if (Math.hypot(x - TOWER.x, z - TOWER.z) < 42 || !keep(x, z, r)) continue;
      const [w, h] = sizeFn(r);
      d.position.set(x, heightAt(x, z) - 0.03, z); d.rotation.set(0, rng() * 6.283, 0); d.scale.set(w, h, w); d.updateMatrix(); gm.setMatrixAt(n, d.matrix);
      const dk = rng() < 0.22, k = ((dk ? 0.42 : 0.72) + rng() * 0.45) * (1 - 0.5 * shadeAt(x, z));
      gm.setColorAt(n, col.setRGB(1.0 * k, (dk ? 0.82 : 0.90 + rng() * 0.12) * k, (dk ? 0.5 : 0.72 + rng() * 0.2) * k)); n++;
    }
    gm.count = n; gm.castShadow = false; gm.receiveShadow = true; gm.frustumCulled = false; scene.add(gm);
  };
  scatterGrass(Math.round(30000 * dens), foliage({ map: grassTexture(), flutter: 2.0, trunkSway: 0, trans: 0.35, alphaTest: 0.35, rough: 0.8, lean: 0.20 }),
    (r) => [(0.45 + rng() * 0.6) * (1 + r * 0.006), (0.32 + rng() * 0.5) * (1 + r * 0.004)],
    (x, z, r) => fbm(x * 0.09, z * 0.09, 2) + 0.25 * fbm(x * 0.4, z * 0.4, 1) >= -0.12 + 0.3 * smooth(40, 120, r));
  scatterGrass(Math.round(7000 * dens), foliage({ map: seedGrassTexture(), flutter: 2.6, trunkSway: 0, trans: 0.5, alphaTest: 0.3, rough: 0.8, lean: 0.34 }),
    (r) => [(0.5 + rng() * 0.5) * (1 + r * 0.005), (0.75 + rng() * 0.65) * (1 + r * 0.003)],
    (x, z, r) => r < 85 && fbm(x * 0.05 + 9, z * 0.05, 2) > 0.02);

  // fallen leaves: thick under the crowns, thinning onto the path
  {
    const flat = new THREE.PlaneGeometry(1, 1); flat.rotateX(-Math.PI / 2);
    flat.setAttribute('aAO', new THREE.BufferAttribute(new Float32Array(4).fill(1), 1));
    const N = Math.round(4200 * dens), lm = new THREE.InstancedMesh(flat, foliage({ map: leafTexture(), flutter: 0, trunkSway: 0, trans: 0.15, alphaTest: 0.5, rough: 0.75 }), N);
    const near = plants.filter((p) => p.vi <= 2 && Math.hypot(p.x, p.z) < 95);
    let n = 0, guard = 0;
    while (n < N && guard++ < N * 10) {
      let x, z;
      if (rng() < 0.72 && near.length) { const p = near[(rng() * near.length) | 0], a = rng() * 6.283, r = p.r * 1.5 * Math.sqrt(rng()); x = p.x + Math.cos(a) * r + 1.2; z = p.z + Math.sin(a) * r; }
      else { z = -10 - rng() * 70; x = pathX(z) + (rng() - 0.5) * 9; }
      if (Math.hypot(x, z) < 8) continue;
      const s = 0.10 + rng() * 0.10;
      d.position.set(x, heightAt(x, z) + 0.025, z); d.rotation.set((rng() - 0.5) * 0.5, rng() * 6.283, (rng() - 0.5) * 0.5); d.scale.set(s, s, s); d.updateMatrix(); lm.setMatrixAt(n, d.matrix);
      const k = 0.6 + rng() * 0.7; lm.setColorAt(n, col.setRGB(k, k * (0.62 + rng() * 0.55), k * (0.45 + rng() * 0.6))); n++;
    }
    lm.count = n; lm.castShadow = false; lm.receiveShadow = true; lm.frustumCulled = false; scene.add(lm);
  }
  // leaves letting go: they drop from the crowns near the tower, tumble and drift downwind, settle and fade - every leaf's
  // whole flight is a function of world time, so a frame can be rendered in any order
  {
    const src = plants.filter((p) => p.vi <= 3 && Math.hypot(p.x, p.z) < 110), NL = src.length ? Math.round(2600 * dens) : 0;
    if (NL) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      const aP = new Float32Array(NL * 4), aR = new Float32Array(NL * 4), aC = new Float32Array(NL * 3);
      for (let i = 0; i < NL; i++) {
        const p = src[(rng() * src.length) | 0], a = rng() * 6.283, r = p.r * 0.85 * Math.sqrt(rng());
        const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r, gy = heightAt(x, z);
        aP.set([x, gy + p.h * (0.45 + rng() * 0.45), z, gy], i * 4);
        aR.set([rng(), rng(), rng(), 0.16 + rng() * 0.14], i * 4);
        const pc = PAL[(rng() * PAL.length) | 0], k = 0.55 + rng() * 0.5; aC.set([pc[0] * k, pc[1] * k, pc[2] * k], i * 3);
      }
      g.setAttribute('aP', new THREE.InstancedBufferAttribute(aP, 4)); g.setAttribute('aR', new THREE.InstancedBufferAttribute(aR, 4)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(aC, 3));
      g.instanceCount = NL;
      const fm = new THREE.ShaderMaterial({
        uniforms: { ...U, tLeaf: { value: leafTexture() } }, side: THREE.DoubleSide, transparent: false, alphaToCoverage: true,
        vertexShader: /* glsl */`
          attribute vec4 aP, aR; attribute vec3 aC; uniform float uTime; varying vec2 vUv; varying vec3 vN, vW, vC; varying float vA;
          mat3 rot(vec3 a){ vec3 c = cos(a), s = sin(a);
            return mat3(c.y*c.z, c.y*s.z, -s.y, s.x*s.y*c.z - c.x*s.z, s.x*s.y*s.z + c.x*c.z, s.x*c.y, c.x*s.y*c.z + s.x*s.z, c.x*s.y*s.z - s.x*c.z, c.x*c.y); }
          void main(){
            float drop = aP.y - aP.w, vs = 0.75 + 0.6*aR.y, fall = drop/vs, rest = 2.5 + 3.0*aR.z, per = fall + rest + 2.0 + 6.0*aR.x;
            float age = mod(uTime + aR.x*per*7.3, per);
            float tf = min(age, fall);
            vec2 W = vec2(0.94, 0.34);
            vec3 c = vec3(aP.x, aP.y - tf*vs, aP.z);
            c.xz += W*(1.6 + 2.2*aR.z)*tf + vec2(sin(tf*2.3 + aR.y*6.0), cos(tf*1.9 + aR.z*6.0))*0.45*(0.4 + aR.x);
            c.y = max(c.y, aP.w + 0.03);
            float flying = step(age, fall);
            vec3 ang = flying > 0.5 ? vec3(tf*(2.0 + 3.0*aR.x), tf*(1.3 + 2.0*aR.y) + aR.z*6.0, tf*(2.6 + 2.0*aR.z)) : vec3(0.08, aR.z*6.0 + fall*1.3, 0.05);
            mat3 R = rot(ang);
            vec3 lp = R*(position*aR.w);
            vW = c + lp; vN = R*vec3(0.0, 1.0, 0.0); vUv = uv; vC = aC;
            vA = smoothstep(0.0, 0.4, age)*(1.0 - smoothstep(fall + rest*0.6, fall + rest, age))*smoothstep(1.2, 3.0, distance(c, cameraPosition));
            gl_Position = projectionMatrix*viewMatrix*vec4(vW, 1.0);
          }`,
        fragmentShader: /* glsl */`
          uniform sampler2D tLeaf; varying vec2 vUv; varying vec3 vN, vW, vC; varying float vA;
          ${ATMO}
          void main(){
            vec4 t = texture2D(tLeaf, vUv); if (t.a*vA < 0.45) discard;
            vec3 V = normalize(cameraPosition - vW), n = normalize(vN); if (dot(n, V) < 0.0) n = -n;
            vec3 L = normalize(uSunDir);
            float diff = max(dot(n, L), 0.0), thru = pow(max(dot(-V, L), 0.0), 3.0)*max(-dot(n, L), 0.0);
            float lum = dot(t.rgb, vec3(0.3, 0.6, 0.1));
            vec3 base = vC*(0.55 + 0.9*lum);
            vec3 col = base*(vec3(0.30, 0.27, 0.24) + uSunCol*(2.3*diff + 1.8*thru));
            gl_FragColor = vec4(atmoApply(col, vW, cameraPosition), 1.0);
          }`,
      });
      const fl = new THREE.Mesh(g, fm); fl.frustumCulled = false; scene.add(fl);
    }
  }
  return { quads, plants: plants.length };
}
