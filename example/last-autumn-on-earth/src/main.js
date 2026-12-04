import { flashAt } from './storm.js';
import * as THREE from 'three';
import { U, installAtmosphere, setSun, SUN } from './core.js';
import { Sky, makeEnvironment, skyView, skyViewFor } from './sky.js';
import { Post } from './post.js';
import { buildWorld } from './world.js';
import { buildMotes } from './motes.js';
import { SHOTS, LENGTH, shotIndexAt, shotCamera, shotPoses, worldRate } from './trailer.js';
import { Music, renderScore, TRACKS, LOAD } from './music.js';
import { startRender } from './render.js';

const Q = new URLSearchParams(location.search);
const qf = (k, d) => (Q.has(k) ? parseFloat(Q.get(k)) : d);
const END_CUT = 60.0;   // trailer time of the cut to the end card
const endcard = document.getElementById('endcard'), endT = endcard.querySelector('.t'), endR = endcard.querySelector('.rule'), endB = endcard.querySelector('.by'), endS = endcard.querySelector('.site'), endS2 = endcard.querySelector('.site2'), endX = endcard.querySelector('.tech'), endSub = endcard.querySelector('.sub');
const STILL = Q.has('still');            // deterministic single frame (used for test renders)
const STEP = Q.has('step');              // frames advance only when window.__step(dt) is called (test sequences)
const TEST = STILL || STEP;
const RENDER = STEP && Q.has('render');   // offline film render: fixed size, sub-frame accumulation, encoded in the page
const $ = (id) => document.getElementById(id);
const stage = $('stage'), frameEl = $('frame'), canvas = $('view'), note = $('note');
const ASPECT = 21 / 9, D2R = Math.PI / 180;

async function boot() {
  window.__booted = true;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 is required');
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.info.autoReset = true;
  installAtmosphere();
  setSun(qf('sunel', 13), qf('sunaz', 232));

  // ---- scene & camera -------------------------------------------------------------
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0);          // only switches the atmosphere chunk on
  const camera = new THREE.PerspectiveCamera(35.6, ASPECT, 0.6, 42000);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.color.setRGB(U.uSunCol.value.x, U.uSunCol.value.y * 0.968, U.uSunCol.value.z * 0.925);
  sun.intensity = qf('sun', 6.4 * Math.pow(SUN.lum, 0.5));
  sun.position.copy(U.uSunDir.value).multiplyScalar(420).add(new THREE.Vector3(20, 0, -90));
  sun.target.position.set(20, 0, -90);
  sun.castShadow = true;
  const sm = qf('shadow', 4096);
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera; sc.left = -150; sc.right = 150; sc.top = 150; sc.bottom = -150; sc.near = 10; sc.far = 900;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06; sun.shadow.radius = 2.2;
  scene.add(sun, sun.target);

  const sky = new Sky(renderer, { w: Math.round(1680 * qf('sky', 1.25)), h: Math.round(668 * qf('sky', 1.25)) });
  scene.environment = makeEnvironment(renderer);
  scene.environmentIntensity = qf('env', 1.0);

  const v4 = (k, u) => { if (Q.has(k)) { const a = Q.get(k).split(',').map(Number); u.value.set(a[0], a[1], a[2], a[3]); } };
  v4('look', sky.pass.u.uLook); v4('ci', sky.pass.u.uCirrus); v4('look2', sky.pass.u.uLook2); v4('cq', U.uCloudQ); v4('cp', U.uCloudP); v4('fog', U.uFogP); v4('shn', U.uShadowN);
  const t0 = qf('t', 112);
  const world = await buildWorld(scene, renderer, Q, t0);
  const motes = Q.get('motes') !== '1' ? null : buildMotes(scene, { count: Math.round(qf('motesN', 20000)) });

  const post = new Post(renderer);
  scene.add(post.skyBg.mesh);
  post.film.u.uExposure.value = qf('exp', 0.80);
  // variants of v3 for side-by-side review (?var=3.1 etc.; the build bakes its own default)
  const VARIANTS = {
    '3':   { grain: [0, 1, 0, 0],          storm: null },
    '3.1': { grain: [0.020, 0.85, 0.10, 1], storm: [0.62, 0.30, 0.35, 0.85] },
    '3.2': { grain: [0.028, 1.15, 0.18, 1], storm: [0.45, 0.17, 0.60, 0.7] },
    '3.3': { grain: [0.013, 0.75, 0.06, 1], storm: [0.52, 0.22, 0.45, 0.8] },
    '3.4': { grain: [0.050, 1.35, 0.20, 1], storm: [0.45, 0.17, 0.60, 0.7] },
  };
  const VAR = VARIANTS[Q.get('var') || '3.4'] || VARIANTS['3'];
  post.film.u.uGrain.value.fromArray(VAR.grain);
  // after the chase the weather turns: a storm gathers over the far range, the clouds go dark with only the gap round the sun
  // lit. The cloud buffer of each shot is rendered ahead, so the setting goes in just before that shot's buffer is started.
  const stormFor = (k) => { const u = sky.pass.u.uStorm.value; if (VAR.storm && k >= 2 && mode === 'trailer' && SHOTS[k].storm !== false) u.fromArray(VAR.storm); else u.set(1, 0.48, 0, 0);
    const old = mode === 'trailer' && SHOTS[k] && SHOTS[k].oldClouds; sky.pass.u.uShape.value.set(old ? 0 : 1, old ? 7800 : 10400); };
  v4('fx', post.film.u.uFx); v4('dbg', post.film.u.uDbg);
  if (Q.has('edge')) post.edgeSet = qf('edge', 7.0);
  if (Q.has('shaft')) post.shaftK = qf('shaft', 1);
  post.sunLight = sun; post.volK = qf('vol', 1); const VOLK = post.volK; if (Q.has('heat')) post.heatPx = qf('heat', 7); if (Q.has('shim')) post.shimmer = qf('shim', 0.9); post.volDbg = Q.has('voldbg'); if (Q.has('volb')) post.volBreak = qf('volb', 1.4); if (Q.has('vold')) post.dust.x = qf('vold', 1.2e-4); if (Q.has('volh')) post.dust.y = qf('volh', 350);
  if (Q.has('shth')) post.shaftTh = qf('shth', 1.1);
  const SHAFTK = post.shaftK, SHAFTTH = post.shaftTh;
  if (Q.has('sth')) { const g = Q.get('sth').split(',').map(Number); post.bright.u.uTh.value.set(g[0], g[1] || 14); }
  if (Q.has('grade')) { const g = Q.get('grade').split(',').map(Number); post.film.u.uGrade.value.set(g[0], g[1]); }

  // ---- layout: 16:9 stage with a 21:9 picture, letterboxed -------------------------
  let scale = qf('scale', 1), wantScale = scale, baseW = 0, baseH = 0, msaa = qf('msaa', 4);
  const MAXPIX = qf('maxpix', 1.45e6);
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  let pfs = false;      // phone fallback (iPhone Safari has no element fullscreen): the stage fills the window, rotate to landscape
  let fixedSize = false;
  function layout() {
    if (fixedSize) return;
    const vw = window.innerWidth, vh = window.innerHeight, full = pfs || !!fsEl();
    // windowed: a 16:9 stage with the 21:9 picture letterboxed in it; fullscreen (real or the phone fallback): the stage is
    // the whole screen and the picture is as large as fits
    const sw = full ? vw : Math.min(vw, vh * 16 / 9), sh = full ? vh : sw * 9 / 16;
    stage.style.width = sw + 'px'; stage.style.height = sh + 'px';
    const pw = Math.min(sw, sh * 21 / 9), ph = pw * 9 / 21;
    frameEl.style.width = pw + 'px'; frameEl.style.height = ph + 'px';
    stage.style.fontSize = Math.max(10, sw / 110) + 'px';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = pw * dpr, h = ph * dpr;
    const s = Math.min(1, Math.sqrt(MAXPIX / (w * h)));
    baseW = w * s; baseH = h * s;
    applySize();
  }
  function applySize() {
    const w = Math.max(320, Math.round(baseW * scale)), h = Math.max(137, Math.round(baseH * scale));
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    post.setSize(w, h, msaa);
  }
  layout();
  let rsT = 0;
  window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(layout, 120); });
  function setPfs(on) { pfs = on; document.body.classList.toggle('pfs', on); layout(); window.scrollTo(0, 0); }
  const fullscreen = () => {
    const d = document, el = document.documentElement;
    if (pfs) { setPfs(false); return; }
    if (fsEl()) { const ex = d.exitFullscreen || d.webkitExitFullscreen; if (ex) try { const r = ex.call(d); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ } return; }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) { setPfs(true); return; }
    try {
      const r = req.call(el);
      const lock = () => { try { const o = screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => {}); } catch (e) { /* not supported */ } };
      if (r && r.then) r.then(lock, () => setPfs(true)); else lock();
    } catch (e) { setPfs(true); }
  };
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => setTimeout(layout, 60));
  window.addEventListener('orientationchange', () => setTimeout(layout, 250));
  stage.addEventListener('dblclick', fullscreen);

  // ---- cameras ------------------------------------------------------------------------
  const groundY = world.heightAt(0, 0), HOME = { x: 0, y: groundY + 2.6, z: 0 };
  const ctx = { heightAt: world.heightAt, groundY, flock: world.flockCentre, tower: world.tower, globe: world.globe };
  const cs = { pos: [0, 0, 0], look: [0, 0, -1], fov: 35.6, roll: 0, dof: [30, 140, 11] };   // current camera state
  const lookV = new THREE.Vector3();
  function applyCamera() {
    if (camera.fov !== cs.fov) { camera.fov = cs.fov; camera.updateProjectionMatrix(); }
    camera.position.set(cs.pos[0], cs.pos[1], cs.pos[2]); camera.lookAt(lookV.set(cs.look[0], cs.look[1], cs.look[2]));
    if (cs.roll) camera.rotateZ(cs.roll);
    camera.updateMatrixWorld();
    post.dofSet.set(cs.dof[0], cs.dof[1], cs.dof[2]);
  }

  // free camera: fly through the place. Keyboard (WASD / arrows, Q/E down/up, Shift faster), mouse drag to look, wheel to move;
  // on touch one finger looks and two fingers move.
  const fly = { x: 0, y: groundY + 2.6, z: 0, yaw: Math.atan2(2, 110), pitch: Math.atan2(16.2, 110), ty: 0, tp: 0, vx: 0, vy: 0, vz: 0, keys: new Set(), drag: null, pts: new Map(), wheel: 0, focus: 140 };
  fly.ty = fly.yaw; fly.tp = fly.pitch;
  const TW = world.tower;
  function flyFrom(c) {
    fly.x = c.pos[0]; fly.y = c.pos[1]; fly.z = c.pos[2];
    const dx = c.look[0] - c.pos[0], dy = c.look[1] - c.pos[1], dz = c.look[2] - c.pos[2];
    fly.yaw = fly.ty = Math.atan2(dx, -dz); fly.pitch = fly.tp = Math.max(-0.9, Math.min(0.9, Math.atan2(dy, Math.hypot(dx, dz))));
    fly.vx = fly.vy = fly.vz = 0;
  }
  const look = (dx, dy) => { const k = 0.0032 * cs.fov / 35.6; fly.ty += dx * k; fly.tp = Math.max(-0.9, Math.min(0.9, fly.tp - dy * k)); };
  stage.addEventListener('pointerdown', (e) => {
    if (mode !== 'free' || CAM || e.target.closest('#bar') || e.target.closest('#start')) return;
    fly.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ } stage.classList.add('grabbing');
  });
  stage.addEventListener('pointermove', (e) => {
    const p = fly.pts.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (fly.pts.size === 1) look(-dx, -dy);
    else { fly.touchMove = (fly.touchMove || 0) + dy * 0.05 / fly.pts.size; fly.touchSide = (fly.touchSide || 0) - dx * 0.05 / fly.pts.size; }
  });
  const up = (e) => { fly.pts.delete(e.pointerId); if (!fly.pts.size) stage.classList.remove('grabbing'); };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('wheel', (e) => { if (mode !== 'free') return; e.preventDefault(); fly.wheel -= Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 60); }, { passive: false });
  const MOVE = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r', KeyE: 'u', KeyQ: 'd', ShiftLeft: 'fast', ShiftRight: 'fast' };
  window.addEventListener('keydown', (e) => { if (mode === 'free' && MOVE[e.code]) { fly.keys.add(MOVE[e.code]); if (e.code.startsWith('Arrow')) e.preventDefault(); } });
  window.addEventListener('keyup', (e) => { if (MOVE[e.code]) fly.keys.delete(MOVE[e.code]); });
  window.addEventListener('blur', () => fly.keys.clear());
  // distance to whatever is in the middle of the frame (terrain or the tower), for focus
  function focusDistance(dx, dy, dz) {
    let best = 2500;
    for (let t = 1.5; t < 2500; t *= 1.06) { const x = fly.x + dx * t, y = fly.y + dy * t, z = fly.z + dz * t; if (y < world.heightAt(x, z)) { best = t; break; } }
    const ox = TW.x - fly.x, oz = TW.z - fly.z, hl = Math.hypot(dx, dz) || 1e-6, along = (ox * dx + oz * dz) / (hl * hl);
    if (along > 0) { const px = fly.x + dx * along - TW.x, pz = fly.z + dz * along - TW.z, py = fly.y + dy * along; if (Math.hypot(px, pz) < 16 && py < TW.y + 200 && py > TW.y - 15) best = Math.min(best, along * Math.hypot(dx, dy, dz)); }
    return Math.max(4, best);
  }
  function freeCamera(dt) {
    const k = 1 - Math.exp(-dt * 12);
    fly.yaw += (fly.ty - fly.yaw) * k; fly.pitch += (fly.tp - fly.pitch) * k;
    const cp = Math.cos(fly.pitch), dx = Math.sin(fly.yaw) * cp, dy = Math.sin(fly.pitch), dz = -Math.cos(fly.yaw) * cp, rx = Math.cos(fly.yaw), rz = Math.sin(fly.yaw);
    const ground = world.heightAt(fly.x, fly.z), agl = fly.y - ground;
    const K = fly.keys, sp = (K.has('fast') ? 20 : 6) * Math.min(3, 1 + Math.max(0, agl) / 60);
    let f = (K.has('f') ? 1 : 0) - (K.has('b') ? 1 : 0) + fly.wheel + (fly.touchMove || 0), side = (K.has('r') ? 1 : 0) - (K.has('l') ? 1 : 0) + (fly.touchSide || 0), v = (K.has('u') ? 1 : 0) - (K.has('d') ? 1 : 0);
    fly.wheel *= Math.exp(-dt * 5); fly.touchMove = (fly.touchMove || 0) * Math.exp(-dt * 6); fly.touchSide = (fly.touchSide || 0) * Math.exp(-dt * 6);
    const tvx = (dx * f + rx * side) * sp, tvy = (dy * f + v * 0.6) * sp, tvz = (dz * f + rz * side) * sp, a = 1 - Math.exp(-dt * 4);
    fly.vx += (tvx - fly.vx) * a; fly.vy += (tvy - fly.vy) * a; fly.vz += (tvz - fly.vz) * a;
    fly.x += fly.vx * dt; fly.y += fly.vy * dt; fly.z += fly.vz * dt;
    // keep to the place: above the ground, under 150 m, within 1.6 km, outside the tower
    const r = Math.hypot(fly.x, fly.z); if (r > 1600) { fly.x *= 1600 / r; fly.z *= 1600 / r; }
    fly.y = Math.min(Math.max(fly.y, world.heightAt(fly.x, fly.z) + 1.1), groundY + 150);
    { const ox = fly.x - TW.x, oz = fly.z - TW.z, d = Math.hypot(ox, oz) + 1e-6, rr = fly.y < TW.y + 48 ? 46 : (fly.y < TW.y + 205 ? 15 : 0); if (d < rr) { fly.x = TW.x + ox / d * rr; fly.z = TW.z + oz / d * rr; } }
    cs.pos[0] = fly.x; cs.pos[1] = fly.y; cs.pos[2] = fly.z;
    cs.look[0] = fly.x + dx * 100; cs.look[1] = fly.y + dy * 100; cs.look[2] = fly.z + dz * 100;
    fly.focus += (focusDistance(dx, dy, dz) - fly.focus) * (1 - Math.exp(-dt * 3));
    cs.fov = 35.6; cs.roll = 0; cs.dof = [34, fly.focus, 16];
  }
  const D60 = 75 * D2R;
  const flySky = () => skyView(fly.yaw - D60, fly.yaw + D60, Math.min(80 * D2R, Math.max(40 * D2R, fly.pitch + 32 * D2R)));
  const flyPos = () => new THREE.Vector3(fly.x, fly.y, fly.z);

  // ---- trailer ------------------------------------------------------------------------
  const shotSky = SHOTS.map((s) => {
    const poses = shotPoses(s, ctx), mid = poses[Math.floor(poses.length / 2)];
    const view = s.sky ? skyView(s.sky[0] * D2R, s.sky[1] * D2R, s.sky[2] * D2R) : skyViewFor(poses, ASPECT);
    return { view, pos: new THREE.Vector3(mid.pos[0], mid.pos[1], mid.pos[2]) };
  });
  // a shot whose camera follows the flock (dynSky) gets its sky window from where the flock will be at the shot's middle:
  // the flock's goal path at the predicted world time (the world clock runs slower in the speed ramp)
  const skyFor = (k) => {
    const s = SHOTS[k]; if (!s.dynSky || !world.flockGoal) return shotSky[k];
    const Tm = s.t0 + s.dur / 2, inShot = T >= s.t0 && T < s.t0 + s.dur; let x = T, w = time; const end = inShot ? Math.max(Tm, T) : Tm < x ? Tm + LENGTH : Tm;
    while (x < end) { const h = Math.min(0.05, end - x); w += worldRate(x % LENGTH) * h; x += h; }
    const g = world.flockGoal(0, w, [0, 0, 0]);
    const poses = shotPoses(s, { ...ctx, flock: (kk, out) => { out[0] = g[0]; out[1] = g[1]; out[2] = g[2]; return out; } }), mid = poses[2];
    const view = skyViewFor(poses, ASPECT); view.y += 16 * D2R;   // margin: the flock centre lags its goal
    return { view, pos: new THREE.Vector3(mid.pos[0], mid.pos[1], mid.pos[2]) };
  };
  let mode = Q.has('free') ? 'free' : 'trailer';
  let T = qf('tt', 0) % LENGTH, cur = -1, prepared = -1, paused = false, freeNext = 0;
  const music = new Music();
  function enterShot(i, time) {
    const s = SHOTS[i], j = (i + 1) % SHOTS.length, left = s.t0 + s.dur - T;
    post.reset();
    if (prepared === i && sky.busy) sky.promote(0); else { stormFor(i); { const q = skyFor(i); sky.setCurrent(q.view, q.pos, time + left / 2); } }
    stormFor(j); { const q = skyFor(j); sky.prepare(q.view, q.pos, time + left + SHOTS[j].dur / 2); } prepared = j;
    if (wantScale !== scale) { scale = wantScale; applySize(); }
    cur = i;
  }
  function enterFree(time) {
    post.reset(); cur = -1; prepared = -1;
    flyFrom(cs);                                    // the free camera starts where the trailer camera is now
    sky.setCurrent(flySky(), flyPos(), time); freeNext = time + 5;
    stage.classList.add('free'); showHint();
  }

  // explicit camera for look development: cam=px,py,pz,lx,ly,lz,fov[,focus,blur]
  let CAM = Q.has('cam') ? Q.get('cam').split(',').map(Number) : null;

  // ---- start-up --------------------------------------------------------------------------
  let time = t0;
  const setCam = (a) => {
    CAM = a; cs.pos = a.slice(0, 3); cs.look = a.slice(3, 6); cs.fov = a[6] || 35.6; cs.roll = 0; cs.dof = [a[8] ?? 30, a[7] ?? 140, a[9] ?? 11];
    sky.setCurrent(skyViewFor([{ pos: cs.pos, look: cs.look, fov: cs.fov }], ASPECT), new THREE.Vector3(...cs.pos), time); post.reset();
  };
  if (CAM) setCam(CAM);
  else if (mode === 'free') {
    stage.classList.add('free');
    if (TEST) sky.setCurrent(flySky(), flyPos(), time); else { await sky.setCurrentAsync(flySky(), flyPos(), time); freeNext = time + 5; }
  } else if (!TEST) {
    const i = shotIndexAt(T), s = SHOTS[i], j = (i + 1) % SHOTS.length, left = s.t0 + s.dur - T;
    stormFor(i); { const q = skyFor(i); await sky.setCurrentAsync(q.view, q.pos, time + left / 2); }
    stormFor(j); { const q = skyFor(j); sky.prepare(q.view, q.pos, time + left + SHOTS[j].dur / 2); } prepared = j; cur = i;
  }
  let startWanted = false;   // the loader stays up until the first frames are really on screen (shader compiles can take seconds on phones)

  // ---- interface (letterbox bar + start overlay) ---------------------------------------------
  const ui = { start: $('start'), bar: $('bar'), play: $('bPlay'), sound: $('bSound'), mode: $('bMode'), full: $('bFull'), prog: $('prog'), seek: $('seek'), ticks: $('ticks'), knob: $('knob'), tip: $('tip') };
  let soundOn = false, idleT = 0, hintT = 0;
  function showHint() { const h = $('hint'); if (!h) return; h.classList.add('on'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('on'), 7000); }
  const refresh = () => {
    ui.play.textContent = paused ? '▶' : '❚❚';
    ui.sound.textContent = soundOn ? 'Sound: on' : 'Sound: off';
    ui.mode.textContent = mode === 'trailer' ? 'Free camera' : 'Trailer';
  };
  async function setSound(on, restart) {
    if (on) {
      ui.sound.textContent = 'Sound: loading…';
      try { await music.start(restart ? 0 : T); soundOn = true; if (paused) music.pause(); } catch (e) { console.warn('audio failed', e); soundOn = false; }
    } else { music.mute(true); soundOn = false; }
    if (on && soundOn) music.mute(false);
    refresh();
  }
  function setPaused(p) { paused = p; if (music.started) { if (p) music.pause(); else music.resume(); } refresh(); }
  // jump to a point of the trailer (picture and score together)
  function seek(t) {
    t = Math.max(0, Math.min(LENGTH - 0.05, t));
    if (mode !== 'trailer') setMode('trailer');
    T = t; cur = -1; prepared = -1;
    if (music.started) { const wasPaused = paused; music.start(t).then(() => { if (wasPaused) music.pause(); }); }
  }
  const SHOT_NAMES = { wide: 'The rider', chase: 'Chase', 'crane-up': 'Crane up', trunk: 'Tower trunk', 'orbit-fast': 'Orbit', track: 'Through the trees', globe: 'The globe', spiral: 'Spiral up', flock: 'The flock', 'orbit-right': 'Arc right', 'crane-down': 'Crane down', home: 'Finale' };
  const fmt = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  let dragT = null;
  function setMode(m) { mode = m; if (m === 'free') enterFree(time); else { cur = -1; stage.classList.remove('free'); fly.keys.clear(); } refresh(); }
  if (!TEST && ui.bar) {
    music.prepare();                                   // the score is synthesised in the background while the scene starts
    startWanted = true;
    $('bStart').addEventListener('click', async () => {
      // the picture restarts from the first frame at the moment the score is ready, so both begin together
      const b = $('bStart'); b.disabled = true; b.classList.add('busy');
      const tick = () => { $('bStartT').textContent = 'Loading ' + Math.round(LOAD.p * 100) + '%'; };
      tick(); const iv = setInterval(tick, 150);
      if (mode !== 'trailer') setMode('trailer'); if (paused) setPaused(false);
      await setSound(true, true);
      LOAD.p = 1; tick(); clearInterval(iv);
      ui.start.hidden = true; T = 0; cur = -1; prepared = -1;
    });
    $('bSilent').addEventListener('click', () => { ui.start.hidden = true; });
    ui.play.addEventListener('click', () => setPaused(!paused));
    ui.sound.addEventListener('click', () => setSound(!soundOn, false));
    ui.mode.addEventListener('click', () => setMode(mode === 'trailer' ? 'free' : 'trailer'));
    ui.full.addEventListener('click', fullscreen);
    { const x = $('bRotX'); if (x) x.addEventListener('click', () => setPfs(false)); }

    ui.bar.addEventListener('dblclick', (e) => e.stopPropagation());
    for (const s of SHOTS) if (s.t0 > 0) { const i = document.createElement('i'); i.style.left = (s.t0 / LENGTH * 100) + '%'; ui.ticks.appendChild(i); }
    const posT = (e) => { const r = ui.seek.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * LENGTH; };
    const showTip = (t) => { const i = shotIndexAt(t); ui.tip.textContent = fmt(t) + ' · ' + (t >= END_CUT ? 'Credits' : (i + 1) + '. ' + (SHOT_NAMES[SHOTS[i].name] || SHOTS[i].name)); ui.tip.style.left = (t / LENGTH * 100) + '%'; };
    ui.seek.addEventListener('pointermove', (e) => { const t = posT(e); showTip(t); if (dragT !== null) dragT = t; });
    ui.seek.addEventListener('pointerdown', (e) => { e.stopPropagation(); ui.seek.setPointerCapture(e.pointerId); ui.seek.classList.add('drag'); dragT = posT(e); showTip(dragT); });
    const endDrag = () => { if (dragT === null) return; const t = dragT; dragT = null; ui.seek.classList.remove('drag'); seek(t); };
    ui.seek.addEventListener('pointerup', endDrag); ui.seek.addEventListener('pointercancel', endDrag);
    const wake = () => { idleT = performance.now(); ui.bar.classList.add('on'); };
    stage.addEventListener('pointermove', wake); stage.addEventListener('pointerdown', wake); wake();
    setInterval(() => { if (performance.now() - idleT > 2600) ui.bar.classList.remove('on'); }, 400);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); setPaused(!paused); }
      // Cyrillic letters below are the same physical keys on a Ukrainian keyboard layout
      else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') setSound(!soundOn, false);
      else if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') fullscreen();
      else if (e.key === 'c' || e.key === 'C' || e.key === 'с' || e.key === 'С') setMode(mode === 'trailer' ? 'free' : 'trailer');
      else if (mode === 'trailer' && (e.code === 'ArrowRight' || e.code === 'ArrowLeft')) {
        e.preventDefault();
        const i = mode === 'trailer' ? shotIndexAt(T) : -1, back = e.code === 'ArrowLeft';
        // left: start of this shot, or the previous one if we are already at its start
        const j = back ? (i >= 0 && T - SHOTS[i].t0 > 1.2 ? i : Math.max(0, i - 1)) : Math.min(SHOTS.length - 1, i + 1);
        seek(SHOTS[j].t0);
      }
      wake();
    });
    refresh();
  }

  // ---- main loop ---------------------------------------------------------------------
  let shFollow = false, outRT = null, mbFill = 1, last = performance.now(), frames = 0, acc = 0, accN = 0, fade = (TEST || Q.has('nofade')) ? 1 : 0, shadowTick = 0, shadowEvery = 3, tier = 0, stepDt = 0;
  const smooth01 = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  function frame(now) {
    const raw = STILL ? 0 : STEP ? stepDt : (Q.has('dt') ? qf('dt', 0.033) : Math.min(0.1, (now - last) / 1000)); last = now;
    const dt = paused ? 0 : raw;
    const wdt = dt * (mode === 'trailer' && !CAM && !Q.has('noslow') ? worldRate(T) : 1);   // world step (slowed in the speed ramp)
    time += wdt; U.uTime.value = time;
    // trailer clock: the music is the master clock once it is running
    if (music.running) T = music.time(); else T = (T + dt) % LENGTH;
    let tf = 1;
    if (CAM) { /* fixed look-dev camera */ }
    else if (mode === 'trailer') {
      const i = shotIndexAt(T);
      if (i !== cur) enterShot(i, time);
      const s = SHOTS[i], u = (T - s.t0) / s.dur;
      shotCamera(s, u, ctx, cs);
      post.film.u.uPunch.value = Q.has('punch') ? qf('punch', 0) : (s.punch || 0);
      post.volK = VOLK * (s.vol ?? 1);
      { const sh = s.shaft ? s.shaft[0] + (s.shaft[1] - s.shaft[0]) * smooth01(u) : 1;
        post.shaftK = SHAFTK * sh; post.shaftTh = SHAFTTH * (s.shth ?? 1); }
      if (s.tint) post.film.u.uTint.value.set(s.tint[0], s.tint[1], s.tint[2]); else post.film.u.uTint.value.set(1, 1, 1);
      sky.pump(Math.min(1, u * 1.5 + 0.04), 8);
      tf = smooth01(T / 1.4) * (1 - smooth01((T - END_CUT + 1.8) / 2.8));     // slow fade to black through the last hit (58.2-61 s); the end card rises out of the black
    } else {
      freeCamera(raw); post.film.u.uPunch.value = 0;
      if (!STILL) {
        // the sky window follows the view: re-rendered every few seconds, sooner when the camera turns or travels far
        const A = sky.A, dyaw = Math.abs(Math.atan2(Math.sin(fly.yaw - A.view.x), Math.cos(fly.yaw - A.view.x)));
        const far = Math.hypot(fly.x - A.pos.x, fly.y - A.pos.y, fly.z - A.pos.z), topOut = fly.pitch + 20 * D2R > A.view.z + A.view.w;
        const urgent = dyaw > 45 * D2R || far > 250 || topOut;
        if (!sky.busy && (time >= freeNext || dyaw > 20 * D2R || far > 100 || topOut)) { sky.prepare(flySky(), flyPos(), time + 1); freeNext = time + 5; }
        if (sky.busy && sky.pump(1, urgent ? 12 : 5) >= 1) sky.promote(urgent ? 0.35 : 1.0);
      }
    }
    applyCamera();
    if (music.amb) music.amb.update(T, time, mode === 'trailer' && !CAM);
    { const yaw = Math.atan2(cs.look[0] - cs.pos[0], -(cs.look[2] - cs.pos[2])), f = flashAt(T, mode === 'trailer' && !CAM, time, yaw);
      post.skyBg.u.uFlash.value.set(f[0], f[1], f[2], f[3] * (Q.has('flash') ? qf('flash', 1) : 1)); }
    world.update(time, wdt, mode === 'free' && !CAM ? camera.position : HOME, camera);
    if (motes) motes.update(sun, cs.dof, post.h / 820, (mode === 'trailer' && !CAM && cur >= 0 && SHOTS[cur].motes !== undefined) ? SHOTS[cur].motes : qf('motesK', 1));
    { const bs = world.bike(Q.has('bikeT') ? qf('bikeT', 9) : T, Q.has('bikeT') || (mode === 'trailer' && !CAM));
      if (bs) post.mbObj.set(bs.x, bs.y + 0.3, bs.z, 2.6); else post.mbObj.set(0, 0, 0, 0);
      post.setHeat(bs && bs.heat ? bs.heat : null);
      post.mbScale = (mode === 'trailer' && !CAM && cur >= 0 && SHOTS[cur].mb) || 1; if (RENDER) post.mbScale = mbFill + Math.max(0, post.mbScale - 1);
    // v3.7: out on the plain the sun's shadow map follows the hoverbike (a tight 44 m square), so the bike, the rider and the
    // scrub throw real, crisp shadows on the sand; back at the tower it returns to the 300 m square round the base
    { const bs2 = bs, sc2 = sun.shadow.camera;
      // v3.10: only while the camera is with the bike. (In v3.7-3.9 it also followed the bike - kilometres away - during the
      // tower shots, so the tower lost its shadows and got them back with a jump when the bike's run ended.)
      const follow = !!bs2 && Math.hypot(bs2.x - 20, bs2.z + 90) > 170 && Math.hypot(camera.position.x - bs2.x, camera.position.z - bs2.z) < 90 && !Q.has('nobikeshadow');
      if (follow || shFollow) {
        const ext = follow ? 22 : 150;
        if (follow) sun.target.position.set(bs2.x, bs2.ground ?? bs2.y, bs2.z); else sun.target.position.set(20, 0, -90);
        sun.position.copy(U.uSunDir.value).multiplyScalar(follow ? 160 : 420).add(sun.target.position);
        if (sc2.right !== ext) { sc2.left = -ext; sc2.right = ext; sc2.top = ext; sc2.bottom = -ext; sc2.far = follow ? 400 : 900; sc2.updateProjectionMatrix(); }
        sun.target.updateMatrixWorld(); sun.updateMatrixWorld(); shadowTick = 0; shFollow = follow;
      } } }
    sky.tick(dt);
    if (shadowTick-- <= 0) { renderer.shadowMap.needsUpdate = true; shadowTick = shadowEvery; }
    // end card: the title on the last hit, then the credit; the wind and the birds carry on underneath
    { const on = mode === 'trailer' && !CAM, out = smooth01((LENGTH - T) / 1.2), a = on ? smooth01((T - END_CUT - 0.9) / 1.8) * out : 0, b = on ? smooth01((T - END_CUT - 2.6) / 1.5) * out : 0;
      if (a > 0) { endT.style.opacity = a; endT.style.letterSpacing = (0.38 + 0.06 * Math.min(1, (T - END_CUT) / 10)) + 'em'; endSub.style.opacity = on ? smooth01((T - END_CUT - 1.7) / 1.6) * out : 0; endR.style.opacity = b; endB.style.opacity = b; endS.style.opacity = b; endS2.style.opacity = b; endX.style.opacity = on ? smooth01((T - END_CUT - 3.6) / 1.5) * out : 0; endcard.style.visibility = 'visible'; }
      else if (endcard.style.visibility !== 'hidden') endcard.style.visibility = 'hidden'; }
    fade = Math.min(1, fade + raw / 2.0); post.film.u.uFade.value = fade * fade * (3 - 2 * fade) * tf;
    post.render(scene, camera, sky, outRT, dt, time);
    frames++;
    if (frames === 3) { if (note.parentNode) note.remove(); if (startWanted) ui.start.hidden = false; }
    if (ui.prog && (frames & 1) === 0) { const p = mode === 'trailer' ? (dragT !== null ? dragT : T) / LENGTH : 0; ui.prog.style.transform = 'scaleX(' + p + ')'; ui.knob.style.left = (p * 100) + '%'; }
    // adaptive resolution: in the trailer a change of resolution waits for the next cut, where it cannot be seen
    if (!TEST && !Q.has('scale') && !paused) {
      acc += raw; accN++;
      if (accN >= 45) {
        const ms = acc / accN * 1000; acc = 0; accN = 0;
        if (frames > 100) {
          if (ms > 30 && wantScale > 0.5) wantScale = Math.max(0.5, wantScale * 0.86);
          else if (ms > 36 && tier === 0) { tier = 1; shadowEvery = 8; msaa = 2; applySize(); }
          else if (ms < 15 && wantScale < 1) wantScale = Math.min(1, wantScale * 1.08);
          if (wantScale !== scale && (mode !== 'trailer' || ms > 48)) { scale = wantScale; applySize(); }
        }
      }
    }
    if (STILL) { if (frames >= 2) { window.__shotReady = true; return; } }
    if (Q.has('frames') && frames >= qf('frames', 30)) { window.__shotReady = true; window.__info = { ...window.__info, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, scale, t: time.toFixed(2), T: T.toFixed(2) }; if (Q.has('stop')) return; }
    if (!STEP) requestAnimationFrame(frame);
  }
  window.__music = music; window.__renderScore = renderScore;
  window.__cam = setCam; window.__setMode = (m) => setMode(m); window.__fly = fly; window.__seek = (t) => { CAM = null; mode = 'trailer'; T = t; cur = -1; prepared = -1; };
  if (RENDER) {
    fixedSize = true; shadowEvery = 0;
    window.__offline = startRender({ renderer, post, Q, LENGTH, endcard, frameEl,
      size: (W, H) => { renderer.setSize(W, H, false); post.setSize(W, H, msaa); canvas.style.width = '960px'; canvas.style.height = Math.round(960 * H / W) + 'px'; },
      step: (dt) => { stepDt = dt; frame(performance.now()); }, setOut: (rt) => { outRT = rt; }, setFill: (f) => { mbFill = f; },
      getT: () => T, getTime: () => time, shotAt: (t) => SHOTS[shotIndexAt(t)] });
    window.__shotReady = true; return;
  }
  if (STEP) { window.__step = (dt) => { stepDt = dt; frame(performance.now()); return T; }; frame(performance.now()); window.__shotReady = true; return; }
  requestAnimationFrame(frame);
}

boot().catch((e) => { console.error(e); if (note) { note.classList.add('err'); note.textContent = 'Could not start the scene: ' + e.message; } window.__shotError = String(e && e.stack || e); });
