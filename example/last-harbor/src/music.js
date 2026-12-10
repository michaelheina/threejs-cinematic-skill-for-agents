// Score + sound design for the 56 s loop (48 s of picture, 8 s of title), synthesised once with the Web Audio API in an
// OfflineAudioContext. 60 BPM, 4 s bars, D minor. Hits on the cuts at 20 and 32, the last at 45.8 under the fade.
// The sound design is cut to the same clock: thunder after each flash, whooshes into cuts, the shuttle flying past,
// the roar of the jets following the shot.
import { FLASHES } from './events.js';
import { LENGTH } from './trailer.js';
export const LOOP = LENGTH;
export const LOAD = { p: 0 };
// the scores to choose from (button in the bar, key T); the first one plays by default
export const TRACKS = [
  { file: 'mix-ambient.mp3', label: 'Ambient' },   // the approved score (earlier variants live in versions/v5–v8)
];

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
function lcg(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; }; }
function impulse(C, secs, sr, decay = 1.25) {
  const n = Math.floor(secs * sr), b = C.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const rnd = lcg(999 + ch * 77), d = b.getChannelData(ch); let lp = 0;
    for (let i = 0; i < n; i++) { const t = i / sr, env = Math.exp(-t * decay) * (1 - Math.exp(-t * 60)); lp += (rnd() - lp) * (0.45 * Math.exp(-t * 0.7) + 0.05); d[i] = lp * env; }
  }
  return b;
}
function noiseBuf(C, secs, sr, seed, brown = false) {
  const n = Math.floor(secs * sr), b = C.createBuffer(1, n, sr), d = b.getChannelData(0), rnd = lcg(seed);
  let last = 0;
  for (let i = 0; i < n; i++) { const w = rnd(); if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
  return b;
}

export async function renderScore(sr = 44100) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const C = new OAC(2, Math.ceil(LOOP * sr), sr);
  const G = (v, to) => { const g = C.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
  const shaper = (k = 1.5) => { const w = C.createWaveShaper(), n = 4096, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * x) / Math.tanh(k); } w.curve = c; return w; };
  const clip = shaper(1.2); clip.connect(C.destination);
  const master = G(0.62, clip);
  // the end of the loop fades so it comes back to silence
  master.gain.setValueAtTime(0.62, 0); master.gain.setValueAtTime(0.62, LOOP - 3.0); master.gain.linearRampToValueAtTime(0.0, LOOP - 0.2);
  const rev = C.createConvolver(); rev.buffer = impulse(C, 6.0, sr, 0.95); rev.connect(G(0.5, master));
  const bus = (level, send) => { const b = G(level, master); if (send) b.connect(G(send, rev)); return b; };
  const sub = bus(0.20, 0.05), pad = bus(0.17, 0.8), ost = bus(0.32, 0.35), brass = bus(0.30, 0.45), drums = bus(0.50, 0.35), theme = bus(0.24, 0.7), fx = bus(0.55, 0.4), amb = bus(0.40, 0.25);
  const white = noiseBuf(C, 6, sr, 7), brown = noiseBuf(C, 8, sr, 11, true);
  const osc = (type, f, t0, t1, det = 0) => { const o = C.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.start(t0); o.stop(t1); return o; };
  const nsrc = (buf, t0, t1, rate = 1) => { const s = C.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.start(t0, (t0 * 0.37) % 4); s.stop(t1); return s; };
  const filt = (type, f, q = 0.7) => { const b = C.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const pan = (p, to) => { const s = C.createStereoPanner(); s.pan.value = p; s.connect(to); return s; };
  const env = (g, pts) => { g.gain.setValueAtTime(pts[0][1], pts[0][0]); for (const [t, v] of pts.slice(1)) g.gain.linearRampToValueAtTime(v, t); };

  // ---- sub drone: D, swelling with the arrangement ----
  { const g = G(0, sub); env(g, [[0, 0], [3, 0.35], [8, 0.5], [19.9, 0.7], [20, 1.0], [30, 0.9], [32, 1.1], [40, 0.6], [44, 0.7], [47, 0.9], [54, 0.3], [56, 0]]);
    const lp = filt('lowpass', 140); lp.connect(g);
    osc('sine', mtof(26), 0, LOOP).connect(lp); osc('sawtooth', mtof(38), 0, LOOP, -6).connect(G(0.25, lp)); osc('sawtooth', mtof(38), 0, LOOP, 7).connect(G(0.25, lp)); }

  // ---- pad: slow chords, filter opening with the arc ----
  const CH = [[0, [50, 53, 57, 62]], [8, [46, 50, 53, 58]], [16, [43, 50, 55, 58]], [20, [50, 53, 57, 62]], [24, [46, 53, 58, 62]], [28, [45, 52, 57, 61]], [32, [50, 57, 62, 65]], [36, [46, 53, 58, 65]], [40, [43, 50, 55, 62]], [44, [45, 49, 52, 57]], [46, [50, 53, 57, 62]], [56, null]];
  { const lp = filt('lowpass', 500, 0.5); lp.connect(pad);
    env({ gain: lp.frequency }, [[0, 380], [16, 700], [20, 1100], [31, 1600], [32, 2600], [40, 900], [46, 1500], [56, 500]]);
    for (let k = 0; k < CH.length - 1; k++) {
      const [t, notes] = CH[k], t1 = CH[k + 1][0];
      for (const m of notes) { const g = G(0, lp); env(g, [[Math.max(0, t - 0.5), 0], [t + 1.2, 1], [t1 - 0.2, 1], [t1 + 1.8, 0]]);
        for (const d of [-9, 0, 8]) osc('sawtooth', mtof(m), Math.max(0, t - 0.5), t1 + 1.9, d).connect(G(0.33, g)); }
    }
  }
  // ---- high shimmer in the quiet sections ----
  { const hp = filt('highpass', 1800); hp.connect(G(0.06, theme)); const rnd = lcg(5);
    for (const [a, b] of [[0, 9], [39.5, 48]]) for (let t = a; t < b; t += 0.5) { const m = [74, 77, 81, 86, 89][Math.floor((rnd() * 0.5 + 0.5) * 5)], g = G(0, hp); env(g, [[t, 0], [t + 0.8, 0.5], [t + 3.5, 0]]); osc('sine', mtof(m), t, t + 3.6).connect(g); } }

  // ---- ostinato: muted 16ths on D, gated by the sections ----
  { const pat = [50, 50, 53, 50, 57, 50, 53, 52, 50, 50, 53, 50, 58, 57, 53, 52];
    const lp = filt('lowpass', 600, 4); lp.connect(ost);
    env({ gain: lp.frequency }, [[8, 420], [19.9, 900], [20, 1400], [28, 1300], [31.6, 4200], [32, 1800], [40, 700], [44, 900], [46, 600]]);
    const step = 0.25;
    const on = (t) => (t >= 8 && t < 31.65) || (t >= 32 && t < 40) || (t >= 44 && t < 45.8);
    for (let t = 8, i = 0; t < 46; t += step, i++) {
      if (!on(t)) continue;
      const m = pat[i % 16] + (t >= 32 && t < 40 ? 12 * (i % 2) : 0) + (t >= 24 && t < 28 ? -2 * (Math.floor(i / 16) % 2) : 0);
      const lvl = t < 20 ? 0.45 : t < 28 ? 0.7 : t < 32 ? 0.6 + 0.4 * (t - 28) / 4 : 0.85;
      const g = G(0, lp); env(g, [[t, 0], [t + 0.005, lvl * (i % 4 === 0 ? 1 : 0.7)], [t + 0.16, 0]]);
      osc('sawtooth', mtof(m), t, t + 0.2, -5).connect(g); osc('square', mtof(m), t, t + 0.2, 6).connect(G(0.4, g));
    }
  }
  // ---- braams: the hits ----
  const braam = (t, root, len, k = 1) => {
    const ws = shaper(2.4), lp = filt('lowpass', 120, 1.2); lp.connect(ws); const g = G(0, brass); ws.connect(g);
    env(g, [[t - 0.02, 0], [t + 0.03, 1.0 * k], [t + len * 0.5, 0.7 * k], [t + len, 0]]);
    lp.frequency.setValueAtTime(120, t); lp.frequency.linearRampToValueAtTime(1500, t + 0.35); lp.frequency.exponentialRampToValueAtTime(260, t + len);
    for (const [m, a] of [[root - 24, 1], [root - 12, 0.9], [root - 5, 0.6], [root, 0.5], [root + 3, 0.35]]) for (const d of [-14, 0, 13]) osc('sawtooth', mtof(m), t - 0.02, t + len + 0.1, d).connect(G(a * 0.22, lp));
    // sub drop and the impact
    const so = osc('sine', 90, t, t + 2.6); so.frequency.setValueAtTime(90, t); so.frequency.exponentialRampToValueAtTime(30, t + 2.4);
    const sg = G(0, sub); env(sg, [[t, 0], [t + 0.01, 1.1 * k], [t + 2.5, 0]]); so.connect(sg);
    const nb = nsrc(white, t, t + 1.6), bp = filt('lowpass', 2400); const ng = G(0, drums); env(ng, [[t, 0], [t + 0.005, 0.5 * k], [t + 1.5, 0]]); nb.connect(bp); bp.connect(ng);
  };
  braam(20, 50, 3.6, 1.0); braam(32, 50, 4.5, 1.25); braam(45.8, 50, 7.5, 1.35); braam(36, 46, 2.6, 0.6);
  // ---- drums: low taiko hits ----
  const hit = (t, v = 1, f0 = 120, f1 = 42) => {
    const o = osc('sine', f0, t, t + 0.9); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + 0.35);
    const g = G(0, drums); env(g, [[t, 0], [t + 0.004, 0.9 * v], [t + 0.85, 0]]); o.connect(g);
    const n = nsrc(white, t, t + 0.25), bp = filt('bandpass', 1100, 0.8); const ng = G(0, drums); env(ng, [[t, 0], [t + 0.003, 0.55 * v], [t + 0.18, 0]]); n.connect(bp); bp.connect(ng);
  };
  for (let b = 20; b < 28; b += 4) { hit(b, 1.1); hit(b + 1.5, 0.6); hit(b + 2, 0.85); hit(b + 3, 0.7); hit(b + 3.5, 0.5); }
  for (let t = 28; t < 31.6; t += 0.5) hit(t, 0.4 + 0.5 * (t - 28) / 3.6, 140, 50);
  for (let b = 32; b < 40; b += 4) { hit(b, 1.2); hit(b + 0.75, 0.5); hit(b + 1, 0.9); hit(b + 2, 1.0); hit(b + 2.5, 0.6); hit(b + 3, 0.9); hit(b + 3.25, 0.5); hit(b + 3.5, 0.75); hit(b + 3.75, 0.6); }
  hit(42, 0.6); hit(44, 0.7); hit(45, 0.5); hit(45.5, 0.6);
  // ---- riser into the climax, and the suck-back before it ----
  { const n = nsrc(white, 26, 31.65), bp = filt('bandpass', 300, 1.5); const g = G(0, fx); n.connect(bp); bp.connect(g);
    bp.frequency.setValueAtTime(300, 26); bp.frequency.exponentialRampToValueAtTime(7000, 31.6); env(g, [[26, 0], [31.55, 0.55], [31.65, 0]]);
    const o = osc('sawtooth', mtof(50), 27, 31.65); o.frequency.setValueAtTime(mtof(50), 27); o.frequency.exponentialRampToValueAtTime(mtof(62), 31.6);
    const og = G(0, brass); env(og, [[27, 0], [31.6, 0.25], [31.65, 0]]); o.connect(filt('lowpass', 2000)).connect(og); }
  // ---- theme (horn): climax and reprise ----
  const TH = [[32, 2, 62], [34, 1, 65], [35, 1, 69], [36, 1.5, 67], [37.5, 0.5, 65], [38, 2, 64], [42, 1.5, 62], [43.5, 0.5, 64], [44, 1.8, 65], [45.8, 4, 62]];
  for (const [t, d, m] of TH) {
    const lp = filt('lowpass', 900, 0.9); lp.connect(theme); const g = G(0, lp); env(g, [[t, 0], [t + 0.12, 1], [t + d - 0.1, 0.85], [t + d + 0.6, 0]]);
    lp.frequency.setValueAtTime(600, t); lp.frequency.linearRampToValueAtTime(1600, t + 0.4);
    for (const dt of [-6, 5]) { const o = osc('sawtooth', mtof(m), t, t + d + 0.7, dt); const v = C.createOscillator(); v.frequency.value = 5; const vg = G(6); v.connect(vg); vg.connect(o.detune); v.start(t); v.stop(t + d + 0.7); o.connect(g); }
    osc('sine', mtof(m - 12), t, t + d + 0.7).connect(G(0.4, g));
  }

  // ---- sound design ----
  // air at altitude: always there, a little louder in the open shots
  { const n = nsrc(brown, 0, LOOP, 0.6), bp = filt('bandpass', 420, 0.4); const g = G(0, amb); n.connect(bp); bp.connect(g);
    env(g, [[0, 0], [2, 0.35], [8, 0.4], [12, 0.25], [16, 0.2], [40, 0.25], [42, 0.35], [52, 0.35], [56, 0]]); }
  // the jets: a deep roar whose level follows the shot (distance of the camera), up at the climax
  { const n = nsrc(brown, 0, LOOP, 1.0), lp = filt('lowpass', 320, 0.8), hp = filt('highpass', 55, 0.7); const g = G(0, amb); n.connect(hp); hp.connect(lp); lp.connect(g);
    const n2 = nsrc(white, 0, LOOP), bp = filt('bandpass', 1400, 0.5); const g2 = G(0, amb); n2.connect(bp); bp.connect(g2);
    const L = [[0, 0.0], [6, 0.12], [8, 0.35], [11.9, 0.6], [12, 0.25], [16, 0.25], [20, 0.9], [23.9, 1.2], [24, 0.4], [28, 1.0], [31.9, 1.3], [32, 1.4], [38, 1.25], [38.2, 0.5], [42, 0.4], [47, 0.5], [50, 0.25], [56, 0]];
    env(g, L.map(([t, v]) => [t, v * 0.7])); env(g2, L.map(([t, v]) => [t, v * 0.10])); }
  // station hum in the close shots
  { const lp = filt('lowpass', 400); const g = G(0, amb); lp.connect(g); env(g, [[15.8, 0], [16.2, 0.18], [19.9, 0.18], [20, 0], [24, 0], [24.3, 0.12], [27.9, 0.15], [28, 0]]);
    for (const [f, a] of [[55, 1], [110, 0.5], [165.4, 0.3], [220.6, 0.2]]) osc('sawtooth', f, 15, 29).connect(G(a * 0.3, lp)); }
  // whooshes pre-lapping into the cuts
  const whoosh = (t, len, f0, f1, v, p0 = -0.5, p1 = 0.5) => {
    const sp = C.createStereoPanner(); sp.connect(fx); sp.pan.setValueAtTime(p0, t - len); sp.pan.linearRampToValueAtTime(p1, t + 0.3);
    const n = nsrc(white, t - len, t + 0.4), bp = filt('bandpass', f0, 1.2); const g = G(0, sp); n.connect(bp); bp.connect(g);
    bp.frequency.setValueAtTime(f0, t - len); bp.frequency.exponentialRampToValueAtTime(f1, t + 0.2);
    env(g, [[t - len, 0], [t - 0.05, v], [t + 0.35, 0]]);
  };
  whoosh(8, 1.6, 200, 1600, 0.55); whoosh(12, 1.2, 300, 1800, 0.35, 0.5, -0.5); whoosh(24, 1.0, 250, 1500, 0.3); whoosh(38, 1.2, 1500, 220, 0.4, 0.4, -0.4); whoosh(42, 1.4, 260, 1200, 0.3);
  // the shuttle passing the camera: engine whine with a doppler drop, panned left to right
  { const t0 = 12.0, t1 = 16.2, sp = C.createStereoPanner(); sp.connect(fx); sp.pan.setValueAtTime(-0.7, t0); sp.pan.linearRampToValueAtTime(0.6, t1);
    const g = G(0, sp); env(g, [[t0, 0], [12.6, 0.25], [14.2, 0.5], [15.4, 0.35], [t1, 0]]);
    const lp = filt('lowpass', 2200, 0.8); lp.connect(g);
    for (const [f, a] of [[176, 0.5], [352, 0.25], [529, 0.12], [1410, 0.04]]) { const o = osc('sawtooth', f, t0, t1); o.frequency.setValueAtTime(f * 1.04, t0); o.frequency.linearRampToValueAtTime(f * 1.02, 14.2); o.frequency.linearRampToValueAtTime(f * 0.93, t1); o.connect(G(a, lp)); }
    const n = nsrc(brown, t0, t1), bp = filt('bandpass', 700, 0.6); n.connect(bp); bp.connect(G(0.6, lp)); }
  // thunder after the flashes (light first, sound 1.5-3 s later)
  for (const [ft, x, y, z, s] of FLASHES) {
    const dist = Math.hypot(x, z), t = ft + 0.4 + Math.min(2.6, dist / 4000), len = 3.2 + dist / 5000;
    const n = nsrc(brown, t, t + len + 0.2, 0.5), lp = filt('lowpass', 300 - Math.min(160, dist / 80)); const p = pan(Math.max(-0.8, Math.min(0.8, x / 6000)), amb); const g = G(0, p); n.connect(lp); lp.connect(g);
    env(g, [[t, 0], [t + 0.08, 0.9 * s / (1 + dist / 8000)], [t + 0.6, 0.45 * s / (1 + dist / 8000)], [t + 1.1, 0.65 * s / (1 + dist / 8000)], [t + len, 0]]);
  }
  LOAD.p = Math.max(LOAD.p, 0.3);
  const buf = await C.startRendering();
  LOAD.p = Math.max(LOAD.p, 0.95);
  return buf;
}

async function loadMix(url, sr = 48000) {
  const r = await fetch(url, { cache: 'force-cache' });
  if (!r.ok) throw new Error('no mix');
  const total = +r.headers.get('content-length') || 0;
  let ab;
  if (r.body && r.body.getReader && total) {
    const rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; LOAD.p = Math.max(LOAD.p, Math.min(0.9, 0.9 * got / total)); }
    const u = new Uint8Array(got); let o = 0; for (const c of parts) { u.set(c, o); o += c.length; } ab = u.buffer;
  } else ab = await r.arrayBuffer();
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const dec = await new OAC(2, sr, sr).decodeAudioData(ab);
  LOAD.p = Math.max(LOAD.p, 0.97);
  // exactly LOOP long, so the loop clock and the picture agree
  const n = Math.round(LOOP * dec.sampleRate), out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: dec.sampleRate });
  for (let ch = 0; ch < 2; ch++) { const a = dec.getChannelData(Math.min(ch, dec.numberOfChannels - 1)); out.getChannelData(ch).set(a.subarray(0, Math.min(n, a.length))); }
  return out;
}

export class Music {
  constructor() { this.ctx = null; this.buf = null; this.promise = null; this.started = false; this.running = false; this.when = 0; this.offset = 0; this.amb = null; this.track = 0; this.cache = {}; }
  // the mixed soundtracks (ElevenLabs / Suno score + sound design) ship beside the page; the synthesised score is the fallback
  prepare() {
    if (!this.promise) {
      const k = this.track, f = TRACKS[k].file;
      this.cache[k] = this.cache[k] || (f ? loadMix(f) : Promise.reject(new Error('synth'))).catch(() => (this.cache.synth = this.cache.synth || renderScore()));
      this.promise = this.cache[k].then((b) => (this.buf = b));
    }
    return this.promise;
  }
  // switch to another score and keep playing from the same moment of the trailer
  async setTrack(k, at) { this.track = (k + TRACKS.length) % TRACKS.length; this.promise = null; await this.prepare(); if (this.started) { const was = this.running; await this.start(at); if (!was) this.pause(); } }
  // must be called from a user gesture the first time
  async start(offset = 0) {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'playback' });
      this.gain = this.ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(this.ctx.destination);
    }
    const resumed = this.ctx.resume();
    const buf = await this.prepare(); await Promise.race([resumed, new Promise((r) => setTimeout(r, 2500))]);
    if (this.src) { try { this.src.stop(); } catch (e) { /* stopped */ } }
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(this.gain);
    this.offset = ((offset % LOOP) + LOOP) % LOOP; this.when = this.ctx.currentTime + 0.08;
    src.start(this.when, this.offset); this.src = src;
    this.started = true; this.running = true; this.mute(false);
  }
  time() {
    const e = this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0) - this.when;
    const p = e <= 0 ? this.offset : (this.offset + e) % LOOP;
    return ((p % LOOP) + LOOP) % LOOP;
  }
  pause() { if (this.ctx) { this.ctx.suspend(); this.running = false; } }
  resume() { if (this.ctx && this.started) { this.ctx.resume(); this.running = true; } }
  mute(m) { if (!this.ctx) return; const g = this.gain.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(m ? 0 : 0.95, t + 0.35); }
}
