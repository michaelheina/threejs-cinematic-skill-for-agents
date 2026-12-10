import * as THREE from 'three';
import { U, W, installAtmosphere } from './core.js';
import { makeNoise, makeSkyBackdrop, makeEnvironment, SKY_UNI } from './sky.js';
import { Post } from './post.js';
import { buildStation, makeBeacons } from './station.js';
import { buildShuttle } from './shuttle.js';
import { SHOTS, LENGTH, END_CUT, shotIndexAt, shotCamera, SHOT_NAMES } from './trailer.js';
import { Music, LOAD, TRACKS } from './music.js';
import { startRender } from './render.js';
import { buildTraffic } from './traffic.js';
import { flashAt, jetsAt } from './events.js';

const Q = new URLSearchParams(location.search);
if (window.__RENDER_PAGE && !Q.has('play')) { Q.set('step', '1'); Q.set('render', '1'); }   // render.html opens straight into the offline render
const DBG_T0 = typeof __DBGT__ !== 'undefined' ? __DBGT__ : 26;
const qf = (k, d) => (Q.has(k) ? parseFloat(Q.get(k)) : d);
const DBG = typeof __DBG__ !== 'undefined';
const STILL = Q.has('still'), STEP = Q.has('step'), TEST = STILL || STEP;
const RENDER = STEP && Q.has('render');   // offline film render: fixed size, sub-frame accumulation, encoded in the page
const $ = (id) => document.getElementById(id);
const stage = $('stage'), frameEl = $('frame'), canvas = $('view'), note = $('note');
const endcard = $('endcard'), EC = [...endcard.children];
const ASPECT = 21 / 9;

async function boot() {
  window.__booted = true;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false, depth: false });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 is required');
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  installAtmosphere();

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0);           // only switches the atmosphere chunk on
  const camera = new THREE.PerspectiveCamera(28, ASPECT, 1.0, 80000);
  const skyU = SKY_UNI();
  const noise = makeNoise(renderer);
  U.tWeather.value = noise.weather.texture;
  scene.environment = makeEnvironment(renderer, skyU);
  scene.environmentIntensity = qf('env', 2.2);
  const skyBg = makeSkyBackdrop(skyU);
  scene.add(skyBg.mesh);

  // the key: cold light from the upper left (planet shine), a warm rim from the glow on the right horizon
  const key = new THREE.DirectionalLight(0xffffff, qf('key', 3.0));
  key.color.setRGB(U.uSunCol.value.x, U.uSunCol.value.y, U.uSunCol.value.z);
  key.position.copy(U.uSunDir.value).multiplyScalar(1500).add(new THREE.Vector3(0, W.Y0, 0));
  key.target.position.set(0, W.Y0, 0);
  key.castShadow = true;
  const sm = qf('shadow', 4096); key.shadow.mapSize.set(sm, sm);
  { const c = key.shadow.camera; c.left = -560; c.right = 560; c.top = 560; c.bottom = -560; c.near = 400; c.far = 2800; }
  key.shadow.bias = -0.0005; key.shadow.normalBias = 0.4; key.shadow.radius = 2;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xffffff, qf('rim', 1.9));
  rim.color.setRGB(1.0, 0.42, 0.16);
  rim.position.copy(U.uGlowDir.value).setY(0.12).normalize().multiplyScalar(1500).add(new THREE.Vector3(0, W.Y0, 0));
  rim.target.position.set(0, W.Y0, 0); scene.add(rim, rim.target);

  const station = buildStation(scene);
  const shuttle = buildShuttle(scene);
  const traffic = buildTraffic(scene);   // a few distant craft coming and going
  const extra = [];
  for (const p of station.pods) extra.push([p.x, p.y + 80, p.z, 0.2], [p.x + 60, p.y + 6, p.z, 0.6]);
  for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2; extra.push([272 * Math.cos(a), W.Y0 + 84, 272 * Math.sin(a), (k * 0.29) % 1]); }
  extra.push([0, W.Y0 + 614, 0, 0.5]);
  for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + 0.3; extra.push([150 * Math.cos(a), W.Y0 - 175, 150 * Math.sin(a), (k * 0.41) % 1, [1.0, 0.25, 0.05]]); }
  const beacons = makeBeacons(scene, [...station.beacons.map((b, i) => [...b, (i * 0.137) % 1]), ...extra]);
  const shBeacons = shuttle.beacons;
  // steady sodium work lamps on the masts just above the cloud deck (the reference's hot orange light on the right with its flare)
  const lamps = makeBeacons(scene, [[340, W.Y0 - 196, -140, 0, [3.6, 0.85, 0.14]], [322, W.Y0 - 330, -158, 0, [2.4, 0.55, 0.10]], [-290, W.Y0 - 262, 225, 0, [1.8, 0.42, 0.08]]], 1, 1.0);

  if (Q.has('nogeo')) { station.group.visible = false; shuttle.group.visible = false; }
  if (Q.has('nosky')) skyBg.mesh.visible = false;
  if (Q.has('noshut')) shuttle.group.visible = false;
  if (Q.has('nostat')) station.group.visible = false;
  if (Q.has('nobeac')) scene.traverse((o) => { if (o.isPoints) o.visible = false; });
  const post = new Post(renderer, noise, skyBg);
  post.film.u.uExposure.value = qf('exp', 1.75);
  const cl = post.clouds.pass.u;
  cl.uJetN.value[0].copy(station.jetN[0]); cl.uJetN.value[1].copy(station.jetN[1]);
  post.setHeat([[station.jetN[0].clone().add(new THREE.Vector3(0, -6, 0)), station.jetN[0].clone().add(new THREE.Vector3(0, -260, 0))],
                [station.jetN[1].clone().add(new THREE.Vector3(0, -6, 0)), station.jetN[1].clone().add(new THREE.Vector3(0, -260, 0))]]);
  if (Q.has('noheat')) post.setHeat(null);
  if (Q.has('streak')) { const a = Q.get('streak').split(',').map(Number); post.film.u.uFx.value.y = a[0]; if (a.length > 1) post.streakUp = a[1]; }
  post.clouds.strips = qf('strips', 4);
  if (Q.has('noao')) post.ao.u.uAO.value.y = 0;
  if (Q.has('fx')) { const a = Q.get('fx').split(',').map(Number); post.film.u.uFx.value.set(a[0], a[1], a[2], a[3]); }
  if (Q.has('grain')) { const a = Q.get('grain').split(',').map(Number); post.film.u.uGrain.value.set(a[0], a[1], a[2], a[3] ?? 1); }
  if (Q.has('glowk')) post.film.u.uGlowK.value = qf('glowk', 0.045);
  if (Q.has('look')) { const a = Q.get('look').split(',').map(Number); cl.uLook.value.set(a[0], a[1], a[2], a[3]); }
  if (Q.has('slab')) { const a = Q.get('slab').split(',').map(Number); cl.uSlab.value.set(a[0], a[1], a[2], a[3]); }
  if (Q.has('jetp')) { const a = Q.get('jetp').split(',').map(Number); cl.uJetP.value.set(a[0], a[1], a[2], a[3]); }
  if (Q.has('ab')) { const a = Q.get('ab').split(',').map(Number); cl.uAB.value.set(a[0], a[1], a[2] ?? 1, a[3] ?? 1); }
  if (Q.has('glow')) U.uGlow.value.x = qf('glow', 1);
  if (Q.has('cdbg')) cl.uDbg.value.x = qf('cdbg', 1);
  if (Q.has('mist')) cl.uMistK.value = qf('mist', 1);

  // ---- layout: 16:9 stage with a 21:9 picture, letterboxed -------------------------
  let scale = qf('scale', 1), wantScale = scale, baseW = 0, baseH = 0, msaa = qf('msaa', 4);
  const MAXPIX = qf('maxpix', 1.45e6);
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  let pfs = false;
  let fixedSize = false;
  function layout() {
    if (fixedSize) return;
    const vw = window.innerWidth, vh = window.innerHeight, full = pfs || !!fsEl();
    const sw = full ? vw : Math.min(vw, vh * 16 / 9), sh = full ? vh : sw * 9 / 16;
    stage.style.width = sw + 'px'; stage.style.height = sh + 'px';
    const pw = Math.min(sw, sh * 21 / 9), ph = pw * 9 / 21;
    frameEl.style.width = pw + 'px'; frameEl.style.height = ph + 'px';
    stage.style.fontSize = Math.max(10, sw / 110) + 'px';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = pw * dpr, h = ph * dpr, s = Math.min(1, Math.sqrt(MAXPIX / (w * h)));
    baseW = w * s; baseH = h * s;
    applySize();
  }
  function applySize() {
    const w = Math.max(320, Math.round(baseW * scale)), h = Math.max(137, Math.round(baseH * scale));
    renderer.setPixelRatio(1); renderer.setSize(w, h, false);
    post.setSize(w, h, msaa);
    beacons.uniforms.uPx.value = h / 820; shBeacons.uniforms.uPx.value = h / 820; shuttle.engM.uniforms.uPx.value = h / 820; traffic.lm.uniforms.uPx.value = h / 820; lamps.uniforms.uPx.value = h / 820;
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

  // ---- camera state ------------------------------------------------------------------
  const ctx = { shuttle, station };
  const cs = { pos: [0, 0, 0], look: [0, 0, -1], fov: 28, roll: 0, dof: [30, 1200, 11] };
  const lookV = new THREE.Vector3();
  function applyCamera() {
    if (camera.fov !== cs.fov) { camera.fov = cs.fov; camera.updateProjectionMatrix(); }
    camera.position.set(cs.pos[0], cs.pos[1], cs.pos[2]); camera.lookAt(lookV.set(cs.look[0], cs.look[1], cs.look[2]));
    if (cs.roll) camera.rotateZ(cs.roll);
    camera.updateMatrixWorld();
    post.dofSet.set(cs.dof[0], cs.dof[1], cs.dof[2]);
  }
  // free camera: fly round the station
  const fly = { x: 0, y: 400, z: 1200, yaw: 0, pitch: 0, ty: 0, tp: 0, vx: 0, vy: 0, vz: 0, keys: new Set(), pts: new Map(), wheel: 0, focus: 1200 };
  function flyFrom(c) {
    fly.x = c.pos[0]; fly.y = c.pos[1]; fly.z = c.pos[2];
    const dx = c.look[0] - c.pos[0], dy = c.look[1] - c.pos[1], dz = c.look[2] - c.pos[2];
    fly.yaw = fly.ty = Math.atan2(dx, -dz); fly.pitch = fly.tp = Math.max(-1.2, Math.min(1.2, Math.atan2(dy, Math.hypot(dx, dz))));
    fly.vx = fly.vy = fly.vz = 0;
  }
  const look = (dx, dy) => { const k = 0.0032 * cs.fov / 35; fly.ty += dx * k; fly.tp = Math.max(-1.2, Math.min(1.2, fly.tp - dy * k)); };
  stage.addEventListener('pointerdown', (e) => {
    if (mode !== 'free' || e.target.closest('#bar') || e.target.closest('#start')) return;
    fly.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ } stage.classList.add('grabbing');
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
  function freeCamera(dt) {
    const k = 1 - Math.exp(-dt * 12);
    fly.yaw += (fly.ty - fly.yaw) * k; fly.pitch += (fly.tp - fly.pitch) * k;
    const cp = Math.cos(fly.pitch), dx = Math.sin(fly.yaw) * cp, dy = Math.sin(fly.pitch), dz = -Math.cos(fly.yaw) * cp, rx = Math.cos(fly.yaw), rz = Math.sin(fly.yaw);
    const K = fly.keys, sp = K.has('fast') ? 260 : 70;
    const f = (K.has('f') ? 1 : 0) - (K.has('b') ? 1 : 0) + fly.wheel + (fly.touchMove || 0), side = (K.has('r') ? 1 : 0) - (K.has('l') ? 1 : 0) + (fly.touchSide || 0), v = (K.has('u') ? 1 : 0) - (K.has('d') ? 1 : 0);
    fly.wheel *= Math.exp(-dt * 5); fly.touchMove = (fly.touchMove || 0) * Math.exp(-dt * 6); fly.touchSide = (fly.touchSide || 0) * Math.exp(-dt * 6);
    const a = 1 - Math.exp(-dt * 3);
    fly.vx += ((dx * f + rx * side) * sp - fly.vx) * a; fly.vy += ((dy * f + v * 0.7) * sp - fly.vy) * a; fly.vz += ((dz * f + rz * side) * sp - fly.vz) * a;
    fly.x += fly.vx * dt; fly.y += fly.vy * dt; fly.z += fly.vz * dt;
    const r = Math.hypot(fly.x, fly.z); if (r > 6000) { fly.x *= 6000 / r; fly.z *= 6000 / r; }
    fly.y = Math.min(Math.max(fly.y, 60), 2600);
    // keep out of the station body
    { const dxs = fly.x, dzs = fly.z, dys = fly.y - (W.Y0 + 40), d = Math.hypot(dxs / 300, dys / 330, dzs / 300); if (d < 1) { const s = 1 / Math.max(d, 1e-3); fly.x = dxs * s; fly.z = dzs * s; fly.y = W.Y0 + 40 + dys * s; } }
    cs.pos[0] = fly.x; cs.pos[1] = fly.y; cs.pos[2] = fly.z;
    cs.look[0] = fly.x + dx * 100; cs.look[1] = fly.y + dy * 100; cs.look[2] = fly.z + dz * 100;
    const dist = Math.hypot(fly.x, fly.y - W.Y0, fly.z);
    fly.focus += (Math.max(200, dist - 200) - fly.focus) * (1 - Math.exp(-dt * 2));
    cs.fov = 32; cs.roll = 0; cs.dof = [30, fly.focus, 11];
  }

  // ---- trailer ------------------------------------------------------------------------
  let mode = Q.has('free') ? 'free' : 'trailer';
  // the city glimpsed through the gap in the deck, lower left of the hero frame (the reference's depth cue). Physically the
  // ground lies 3 km down and a grazing view could not reach it, so, as in the painting, the lights sit just under the hole.
  const cityGap = (() => {
    const N = 2600, P = new Float32Array(N * 3), C = new Float32Array(N * 3), S = new Float32Array(N); let k = 0, seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    while (k < N) {
      let x = (rnd() * 2 - 1) * 430, z = (rnd() * 2 - 1) * 520;
      if ((x / 430) ** 2 + (z / 520) ** 2 > 1) continue;
      if (rnd() < 0.7) { if (rnd() < 0.5) x = Math.round(x / 38) * 38 + (rnd() - 0.5) * 4; else z = Math.round(z / 44) * 44 + (rnd() - 0.5) * 4; }   // streets
      P.set([-500 + x, 70 + rnd() * 8, -650 + z], k * 3);
      const w = rnd(); C.set(w < 0.75 ? [1.0, 0.70, 0.38] : (w < 0.93 ? [1.0, 0.88, 0.66] : [0.6, 0.8, 1.0]), k * 3);
      const rr = Math.sqrt((x / 430) ** 2 + (z / 520) ** 2); S[k] = (0.6 + 1.6 * rnd() ** 3) * (1 - rr * rr) * (rnd() < 0.35 + 0.6 * (1 - rr) ? 1 : 0.15); k++;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(C, 3)); g.setAttribute('aS', new THREE.BufferAttribute(S, 1));
    const m = new THREE.ShaderMaterial({ uniforms: { uPx: beacons.uniforms.uPx },
      vertexShader: 'attribute vec3 aCol; attribute float aS; uniform float uPx; varying vec3 vC; void main(){ vec4 mv = modelViewMatrix*vec4(position, 1.0); gl_Position = projectionMatrix*mv; vC = aCol*aS; gl_PointSize = uPx*(1.6 + 1.4*aS); }',
      fragmentShader: 'varying vec3 vC; void main(){ vec2 p = gl_PointCoord*2.0 - 1.0; float a = exp(-dot(p, p)*3.5); gl_FragColor = vec4(vC*a*1.3*vec3(0.92, 0.96, 1.05), 1.0); }',
      transparent: false, depthWrite: true, blending: THREE.AdditiveBlending });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.visible = false; scene.add(pts); return pts;
  })();
  let T = qf('tt', 0) % LENGTH, cur = -1, paused = false, time = qf('t', 10);
  const music = new Music();
  let CAM = Q.has('cam') ? Q.get('cam').split(',').map(Number) : null;
  const setCam = (a) => { CAM = a; cs.pos = a.slice(0, 3); cs.look = a.slice(3, 6); cs.fov = a[6] || 28; cs.roll = 0; cs.dof = [a[8] ?? 30, a[7] ?? 1200, a[9] ?? 11]; post.reset(); };
  if (CAM) setCam(CAM);
  let startWanted = false;

  // ---- interface ------------------------------------------------------------------
  const ui = { start: $('start'), bar: $('bar'), play: $('bPlay'), sound: $('bSound'), track: $('bTrack'), mode: $('bMode'), full: $('bFull'), prog: $('prog'), seek: $('seek'), ticks: $('ticks'), knob: $('knob'), tip: $('tip') };
  let soundOn = false, idleT = 0, hintT = 0;
  function showHint() { const h = $('hint'); if (!h) return; h.classList.add('on'); clearTimeout(hintT); hintT = setTimeout(() => h.classList.remove('on'), 7000); }
  const refresh = () => {
    ui.play.textContent = paused ? '▶' : '❚❚';
    ui.sound.textContent = soundOn ? 'Sound: on' : 'Sound: off';
    ui.mode.textContent = mode === 'trailer' ? 'Free camera' : 'Trailer';
    if (ui.track) ui.track.textContent = 'Music: ' + TRACKS[music.track].label;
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
  function seek(t) {
    t = Math.max(0, Math.min(LENGTH - 0.05, t));
    if (mode !== 'trailer') setMode('trailer');
    T = t; cur = -1;
    if (music.started) { const wasPaused = paused; music.start(t).then(() => { if (wasPaused) music.pause(); }); }
  }
  const fmt = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  let dragT = null;
  function setMode(m) { mode = m; if (m === 'free') { post.reset(); cur = -1; flyFrom(cs); stage.classList.add('free'); showHint(); } else { cur = -1; stage.classList.remove('free'); fly.keys.clear(); } refresh(); }
  if (!TEST && ui.bar) {
    music.prepare();
    startWanted = true;
    $('bStart').addEventListener('click', async () => {
      const b = $('bStart'); b.disabled = true; b.classList.add('busy');
      const tick = () => { $('bStartT').textContent = 'Loading ' + Math.round(LOAD.p * 100) + '%'; };
      tick(); const iv = setInterval(tick, 150);
      if (mode !== 'trailer') setMode('trailer'); if (paused) setPaused(false);
      await setSound(true, true);
      LOAD.p = 1; tick(); clearInterval(iv);
      ui.start.hidden = true; T = 0; cur = -1;
    });
    $('bSilent').addEventListener('click', () => { ui.start.hidden = true; T = 0; cur = -1; });
    ui.play.addEventListener('click', () => setPaused(!paused));
    ui.sound.addEventListener('click', () => setSound(!soundOn, false));
    const nextTrack = async () => { if (!ui.track) return; ui.track.textContent = 'Music: loading…'; await music.setTrack(music.track + 1, T); if (!soundOn && music.started) music.mute(true); refresh(); };
    if (ui.track) ui.track.addEventListener('click', nextTrack);
    const qBtn = $('bQual');
    const toggleQ = () => { fullQ = !fullQ; if (fullQ) { wantScale = 1; tier = 0; msaa = 4; scale = 1; applySize(); } if (qBtn) qBtn.textContent = 'Quality: ' + (fullQ ? 'full' : 'auto'); };
    if (qBtn) qBtn.addEventListener('click', toggleQ);
    window.addEventListener('keydown', (e) => { if (e.key === 'q' || e.key === 'Q' || e.key === 'й' || e.key === 'Й') toggleQ(); });
    ui.mode.addEventListener('click', () => setMode(mode === 'trailer' ? 'free' : 'trailer'));
    ui.full.addEventListener('click', fullscreen);
    { const x = $('bRotX'); if (x) x.addEventListener('click', () => setPfs(false)); }
    ui.bar.addEventListener('dblclick', (e) => e.stopPropagation());
    for (const s of SHOTS) if (s.t0 > 0) { const i = document.createElement('i'); i.style.left = (s.t0 / LENGTH * 100) + '%'; ui.ticks.appendChild(i); }
    { const i = document.createElement('i'); i.style.left = (END_CUT / LENGTH * 100) + '%'; ui.ticks.appendChild(i); }
    const posT = (e) => { const r = ui.seek.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * LENGTH; };
    const showTip = (t) => { const i = shotIndexAt(t); ui.tip.textContent = fmt(t) + ' · ' + (t >= END_CUT ? 'Title' : (i + 1) + '. ' + (SHOT_NAMES[SHOTS[i].name] || SHOTS[i].name)); ui.tip.style.left = (t / LENGTH * 100) + '%'; };
    ui.seek.addEventListener('pointermove', (e) => { const t = posT(e); showTip(t); if (dragT !== null) dragT = t; });
    ui.seek.addEventListener('pointerdown', (e) => { e.stopPropagation(); ui.seek.setPointerCapture(e.pointerId); ui.seek.classList.add('drag'); dragT = posT(e); showTip(dragT); });
    const endDrag = () => { if (dragT === null) return; const t = dragT; dragT = null; ui.seek.classList.remove('drag'); seek(t); };
    ui.seek.addEventListener('pointerup', endDrag); ui.seek.addEventListener('pointercancel', endDrag);
    const wake = () => { idleT = performance.now(); ui.bar.classList.add('on'); };
    stage.addEventListener('pointermove', wake); stage.addEventListener('pointerdown', wake); wake();
    setInterval(() => { if (performance.now() - idleT > 2600) ui.bar.classList.remove('on'); }, 400);
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') { e.preventDefault(); setPaused(!paused); }
      else if (e.key === 'm' || e.key === 'M' || e.key === 'ь' || e.key === 'Ь') setSound(!soundOn, false);
      else if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') fullscreen();
      else if (e.key === 'c' || e.key === 'C' || e.key === 'с' || e.key === 'С') setMode(mode === 'trailer' ? 'free' : 'trailer');
      else if (mode === 'trailer' && (e.code === 'ArrowRight' || e.code === 'ArrowLeft')) {
        e.preventDefault();
        const i = shotIndexAt(T), back = e.code === 'ArrowLeft';
        const j = back ? (T - SHOTS[i].t0 > 1.2 ? i : Math.max(0, i - 1)) : Math.min(SHOTS.length - 1, i + 1);
        seek(SHOTS[j].t0);
      }
      wake();
    });
    refresh();
  }

  // ---- main loop ---------------------------------------------------------------------
  let fullQ = false, outRT = null, mbFill = 1;
  let last = performance.now(), frames = 0, acc = 0, accN = 0, fade = (TEST || Q.has('nofade')) ? 1 : 0, shadowTick = 0, stepDt = 0, tier = 0;
  const smooth01 = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  function frame(now) {
    const raw = STILL ? 0 : STEP ? stepDt : Math.min(0.1, (now - last) / 1000); last = now;
    const dt = paused ? 0 : raw;
    time += dt;
    if (music.running) T = music.time(); else if (startWanted && !ui.start.hidden) T = 43.2; else T = (T + dt) % LENGTH;   // a still poster frame behind the start button
    // clouds, wind, jets and blinking are a pure function of trailer time: every playback (and every seek) looks the same,
    // however long the page has been open
    U.uTime.value = (mode === 'trailer' && !CAM && !Q.has('t')) ? 10 + T : time;
    let tf = 1;
    const trailer = mode === 'trailer' && !CAM;
    if (CAM) { /* fixed look-dev camera */ }
    else if (mode === 'trailer') {
      const i = shotIndexAt(T);
      if (i !== cur) { post.reset(); cur = i; if (wantScale !== scale) { scale = wantScale; applySize(); } }
      const s = SHOTS[i], u = (T - s.t0) / s.dur;
      shotCamera(s, u, ctx, cs, T);
      post.film.u.uPunch.value = s.punch || 0;
      if (s.tint) post.film.u.uTint.value.set(s.tint[0], s.tint[1], s.tint[2]); else post.film.u.uTint.value.set(1, 1, 1);
      tf = (startWanted && !ui.start.hidden) ? 1 : smooth01(T / 2.2) * (1 - smooth01((T - END_CUT + 2.4) / 2.6));
    } else { freeCamera(raw); post.film.u.uPunch.value = 0; post.film.u.uTint.value.set(1, 1, 1); }
    applyCamera();
    // events: thrust of the jets, lightning in the clouds, the shuttle
    const tt = trailer || Q.has('tt') ? T : time;
    jetsAt(tt, trailer || Q.has('tt'), U.uJets.value);
    { const f = flashAt(tt, trailer, time); cl.uFlash.value.set(f[0], f[1], f[2], f[3]); }
    shuttle.update(tt, trailer || Q.has('tt'), time);
    traffic.update(tt);
    cityGap.visible = trailer && cur >= 0 && SHOTS[cur].name === 'hero';
    station.update(time);
    if (music.amb) music.amb.update(T, time, trailer);
    if (shadowTick-- <= 0) { renderer.shadowMap.needsUpdate = true; shadowTick = 8; }
    if (!Q.has('mist')) cl.uMistK.value = (trailer && cur >= 0 && SHOTS[cur].mist) || 1;   // the lit haze is the reference's look in the wide shots; inside it (under, impact) it would wash the frame out
    post.mbScale = (trailer && cur >= 0 && SHOTS[cur].mb) || 1; if (RENDER) post.mbScale = mbFill + Math.max(0, post.mbScale - 1);
    // end card
    { const on = trailer, out = smooth01((LENGTH - T) / 1.2);
      const ks = [0.6, 1.6, 2.6, 2.6, 3.4, 4.2];
      let any = false;
      EC.forEach((el, k) => { const a = on ? smooth01((T - END_CUT - (ks[k] ?? 3)) / 1.6) * out : 0; el.style.opacity = a; if (a > 0) any = true; });
      endcard.style.visibility = any ? 'visible' : 'hidden';
      if (any) EC[0].style.letterSpacing = (0.40 + 0.06 * Math.min(1, (T - END_CUT) / 10)) + 'em'; }
    fade = Math.min(1, fade + raw / 2.0); post.film.u.uFade.value = fade * fade * (3 - 2 * fade) * tf;
    post.render(scene, camera, outRT, dt, time);
    frames++;
    if (frames === 3) { if (note.parentNode) note.remove(); if (startWanted) ui.start.hidden = false; if (DBG) { ui.start.hidden = true; T = DBG_T0; cur = -1; } }
    if (DBG && (frames % 20) === 0) {
      let el = document.getElementById('dbg'); if (!el) { el = document.createElement('div'); el.id = 'dbg'; el.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99;font:14px monospace;color:#0f0;background:#000c;padding:6px;white-space:pre'; document.body.appendChild(el); }
      const a = post.clouds.a, all = new Float32Array(a.width * a.height * 4); let px = [0,0,0,0], px2 = [0,0,0,0];
      try { renderer.readRenderTargetPixels(a, 0, 0, a.width, a.height, all); let sT = 0, nan = 0, cov = 0, n = 0, sc = 0; for (let i = 0; i < all.length; i += 16) { const T = all[i + 3]; if (!isFinite(T) || !isFinite(all[i])) { nan++; continue; } sT += T; sc += all[i] + all[i + 1] + all[i + 2]; if (T < 0.5) cov++; n++; } px = [sT / n, cov / n, nan, sc / n]; } catch (e) { px[0] = -1; }
      const gl = renderer.getContext();
      el.textContent = 'T ' + T.toFixed(2) + ' scale ' + scale.toFixed(2) + ' want ' + wantScale.toFixed(2) + ' tier ' + tier + ' msaa ' + msaa + '\nRT ' + post.w + 'x' + post.h + ' cl ' + a.width + 'x' + a.height + ' fps~' + (1 / Math.max(raw, 1e-3)).toFixed(0) +
        '\ncl low ' + Array.from(px).map(v => v.toFixed(3)).join(' ') + '\ncl mid ' + Array.from(px2).map(v => v.toFixed(3)).join(' ') + '\nerr ' + gl.getError() + ' ' + (gl.getParameter(gl.RENDERER)) + ' ' + (renderer.getContext().getExtension('WEBGL_debug_renderer_info') ? gl.getParameter(renderer.getContext().getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL) : '');
    }
    if (ui.prog && (frames & 1) === 0) { const p = mode === 'trailer' ? (dragT !== null ? dragT : T) / LENGTH : 0; ui.prog.style.transform = 'scaleX(' + p + ')'; ui.knob.style.left = (p * 100) + '%'; }
    if (!TEST && !Q.has('scale') && !paused) {
      acc += raw; accN++;
      if (accN >= 45) {
        const ms = acc / accN * 1000; acc = 0; accN = 0;
        if (frames > 100 && !fullQ) {
          // gentle: only when the picture really stutters (< ~26 fps), never under 75 %, and back up as soon as it can
          if (ms > 38 && wantScale > 0.75) wantScale = Math.max(0.75, wantScale * 0.92);
          else if (ms > 45 && tier === 0) { tier = 1; msaa = 2; applySize(); }
          else if (ms < 24 && wantScale < 1) wantScale = Math.min(1, wantScale * 1.08);
          if (wantScale !== scale && (mode !== 'trailer' || ms > 60)) { scale = wantScale; applySize(); }
        }
      }
    }
    if (STILL) { if (frames >= 2) { window.__shotReady = true; return; } }
    if (!STEP) requestAnimationFrame(frame);
  }
  window.__cam = setCam; window.__seek = (t) => { CAM = null; mode = 'trailer'; T = t; cur = -1; };
  window.__music = music; window.__shuttle = shuttle;
  if (RENDER) {
    fixedSize = true; shadowTick = 0; post.clouds.taaK = 0.5; post.clouds.full = !Q.has('halfclouds');
    const bar = $('bar'); if (bar) bar.style.display = 'none'; if (ui.start) ui.start.hidden = true;
    window.__offline = startRender({ renderer, post, endcard, frameEl,
      opts: { W: qf('W', window.__RENDER_W || 1920), H: qf('H', window.__RENDER_H || 822), N: qf('N', 8), q: qf('q', 10), to: Q.has('to') ? +Q.get('to') : undefined, from: Q.has('from') ? +Q.get('from') : (window.__RENDER_FROM || 0) },
      size: (W, H) => { renderer.setPixelRatio(1); renderer.setSize(W, H, false); post.setSize(W, H, msaa);
        beacons.uniforms.uPx.value = H / 820; shBeacons.uniforms.uPx.value = H / 820; shuttle.engM.uniforms.uPx.value = H / 820; traffic.lm.uniforms.uPx.value = H / 820; lamps.uniforms.uPx.value = H / 820;
        canvas.style.width = '960px'; canvas.style.height = Math.round(960 * H / W) + 'px'; },
      step: (dt) => { stepDt = dt; frame(performance.now()); }, setOut: (r) => { outRT = r; }, setFill: (f) => { mbFill = f; },
      getT: () => T, getTime: () => time });
    window.__shotReady = true; return;
  }
  if (STEP) { window.__step = (dt) => { stepDt = dt; frame(performance.now()); return T; }; frame(performance.now()); window.__shotReady = true; return; }
  requestAnimationFrame(frame);
}

boot().catch((e) => { console.error(e); if (note) { note.classList.add('err'); note.textContent = 'Could not start the scene: ' + e.message; } window.__shotError = String(e && e.stack || e); });
