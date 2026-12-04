// Procedural score: a 64-second loop (16 bars of 4/4 at 60 BPM, D minor) synthesised with the Web Audio API.
// It is rendered once, off-line, into a buffer; the reverb tail is folded back onto the start so the loop has no seam.
export const BPM = 60, BEAT = 60 / BPM, BAR = 4 * BEAT, LEN = 16 * BAR, TAIL = 6;
export const LOOP = LEN + 7;     // the trailer loop: 64 s of music, then the end card holds over silence (wind and birds only)

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
// two bars per chord: Dm - Bb - F - C | Dm - Bb - Gm - A
const CHORDS = [
  { bass: 38, pad: [50, 57, 62, 65], root: 50, fifth: 57 },
  { bass: 34, pad: [50, 53, 58, 62], root: 46, fifth: 53 },
  { bass: 41, pad: [48, 53, 57, 60], root: 53, fifth: 60 },
  { bass: 36, pad: [48, 52, 55, 60], root: 48, fifth: 55 },
  { bass: 38, pad: [50, 57, 62, 65], root: 50, fifth: 57 },
  { bass: 34, pad: [50, 53, 58, 62], root: 46, fifth: 53 },
  { bass: 31, pad: [50, 55, 58, 62], root: 43, fifth: 50 },
  { bass: 33, pad: [49, 52, 57, 61], root: 45, fifth: 52 },
];
// theme: [start beat, length in beats, midi note]
const THEME = [
  [16, 2, 69], [18, 2, 72], [20, 3, 77], [23, 1, 76], [24, 2, 76], [26, 1, 74], [27, 1, 72], [28, 3, 67],
  [32, 3, 74], [35, 1, 77], [36, 4, 81], [40, 2, 82], [42, 1, 81], [43, 1, 77], [44, 4, 74],
  [48, 2, 79], [50, 2, 82], [52, 2, 81], [54, 2, 79], [56, 2, 76], [58, 2, 81], [60, 3.5, 76],
];

function impulse(C, secs, sr) {
  const n = Math.floor(secs * sr), b = C.createBuffer(2, n, sr);
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch); let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, env = Math.exp(-t * 1.55) * (1 - Math.exp(-t * 90));
      const k = 0.55 * Math.exp(-t * 0.9) + 0.06;                // the tail darkens as it decays
      lp += (rnd() - lp) * k; d[i] = lp * env;
    }
  }
  return b;
}
function noiseBuffer(C, secs, sr) {
  const n = Math.floor(secs * sr), b = C.createBuffer(1, n, sr), d = b.getChannelData(0);
  let seed = 777; for (let i = 0; i < n; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = seed / 4294967296 * 2 - 1; }
  return b;
}

// solo: optional list of stems to keep (pad, bass, horn, ost, drums, fx) - used to check the balance
export async function renderScore(sr = 44100, solo = null) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const C = new OAC(2, Math.ceil((LEN + TAIL) * sr), sr);
  const on = (name) => !solo || solo.includes(name);
  const G = (v, to) => { const g = C.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
  // master: bus -> soft clip -> out. (No DynamicsCompressorNode: its automatic make-up gain flattened the whole arrangement.)
  const shaper = () => { const w = C.createWaveShaper(), n = 4096, c = new Float32Array(n); for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = 1.5 * x - 0.5 * x * x * x; } w.curve = c; return w; };
  const clip = shaper(); clip.connect(C.destination);
  const master = G(0.6, clip);
  const rev = C.createConvolver(); rev.buffer = impulse(C, 4.6, sr); rev.connect(G(0.42, master));
  const bus = (name, level, send) => { const b = G(on(name) ? level : 0, master); if (send) b.connect(G(send, rev)); return b; };
  const pad = bus('pad', 0.066, 0.7), bass = bus('bass', 0.115, 0.1), horn = bus('horn', 0.19, 0.6), ost = bus('ost', 0.32, 0.3), drumBus = bus('drums', 0.5, 0.38), fx = bus('fx', 0.34, 0.7);
  const drums = shaper(); drums.connect(drumBus);          // the drum group has its own soft clip, so stacked hits round off instead of spiking
  // the sustained groups follow the arc of the arrangement: quiet opening, growing through the first theme, full from bar 9,
  // falling away over the last bar so the loop comes back to the quiet opening
  const arc = (g, pts) => { const base = g.gain.value; g.gain.setValueAtTime(base * pts[0][1], 0); for (const [t, v] of pts.slice(1)) g.gain.linearRampToValueAtTime(base * v, t); };
  if (on('pad')) arc(pad, [[0, 0.42], [8, 0.55], [16, 0.75], [31, 0.85], [33, 1.0], [56, 1.0], [61, 0.75], [64, 0.42], [70, 0.42]]);
  if (on('bass')) arc(bass, [[0, 0.40], [8, 0.55], [16, 0.78], [31, 0.85], [33, 1.0], [56, 1.0], [61, 0.7], [64, 0.40], [70, 0.40]]);
  const noise = noiseBuffer(C, 4, sr);
  const osc = (type, f, t0, t1, detune = 0) => { const o = C.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune; o.start(t0); o.stop(t1); return o; };

  // ---- pad (strings): slow chords, the filter opens with the arrangement ----
  const padLP = C.createBiquadFilter(); padLP.type = 'lowpass'; padLP.Q.value = 0.4; padLP.connect(pad);
  padLP.frequency.setValueAtTime(560, 0); padLP.frequency.linearRampToValueAtTime(820, 16); padLP.frequency.linearRampToValueAtTime(1200, 30); padLP.frequency.linearRampToValueAtTime(2100, 34);
  padLP.frequency.setValueAtTime(2100, 54); padLP.frequency.linearRampToValueAtTime(1000, 62); padLP.frequency.linearRampToValueAtTime(560, LEN + 2);
  const airLP = C.createBiquadFilter(); airLP.type = 'lowpass'; airLP.frequency.value = 3200; airLP.Q.value = 0.3; airLP.connect(G(0.38, pad));
  CHORDS.forEach((c, k) => {
    const t = k * 2 * BAR, d = 2 * BAR;
    for (const m of c.pad) {
      const g = G(0, padLP); g.gain.setValueAtTime(0, Math.max(0, t - 0.6)); g.gain.linearRampToValueAtTime(1, t + 1.6); g.gain.setValueAtTime(1, t + d - 0.6); g.gain.linearRampToValueAtTime(0, t + d + 2.4);
      for (const dt of [-7, 6]) osc('sawtooth', mtof(m), Math.max(0, t - 0.6), t + d + 2.5, dt).connect(g);
      if (t >= 32 && t < 60) {                              // an octave above in the full section, like high strings / voices
        const g2 = G(0, airLP); g2.gain.setValueAtTime(0, t - 0.4); g2.gain.linearRampToValueAtTime(1, t + 2.2); g2.gain.setValueAtTime(1, t + d - 0.6); g2.gain.linearRampToValueAtTime(0, t + d + 2.0);
        for (const dt of [-9, 8]) osc('sawtooth', mtof(m + 12), t - 0.4, t + d + 2.1, dt).connect(g2);
      }
    }
    // ---- bass: sub sine plus a soft saw an octave up ----
    const f = mtof(c.bass), gb = G(0, bass); gb.gain.setValueAtTime(0, Math.max(0, t - 0.2)); gb.gain.linearRampToValueAtTime(1, t + 0.8); gb.gain.setValueAtTime(1, t + d - 0.3); gb.gain.linearRampToValueAtTime(0, t + d + 1.2);
    osc('sine', f, Math.max(0, t - 0.2), t + d + 1.3).connect(G(0.8, gb));
    osc('sine', f / 2, Math.max(0, t - 0.2), t + d + 1.3).connect(G(0.45, gb));
    const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = t >= 32 && t < 56 ? 330 : 210; lp.connect(G(0.42, gb));
    osc('sawtooth', f, Math.max(0, t - 0.2), t + d + 1.3).connect(lp);
  });

  // ---- horns: the theme (one octave at first, doubled below in the full section) ----
  const vib = osc('sine', 5.1, 0, LEN + TAIL), vibG = G(5); vib.connect(vibG);
  const note = (t, d, m, level) => {
    const f = mtof(m), lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(260, t); lp.frequency.exponentialRampToValueAtTime(Math.min(2700, f * 4.2), t + 0.11); lp.frequency.exponentialRampToValueAtTime(Math.min(1900, f * 2.6), t + 0.6);
    const g = G(0, horn); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + 0.07); g.gain.setValueAtTime(level * 0.85, t + Math.max(0.1, d - 0.05)); g.gain.linearRampToValueAtTime(0, t + d + 0.4);
    lp.connect(g);
    for (const dt of [-6, 5]) { const o = osc('sawtooth', f, t, t + d + 0.45, dt); vibG.connect(o.detune); o.connect(lp); }
    const sq = osc('square', f / 2, t, t + d + 0.45); sq.connect(G(0.22, lp));
  };
  for (const [b, d, m] of THEME) {
    const t = b * BEAT, full = b >= 32;
    note(t, d * BEAT, m, full ? 1.0 : 0.72);
    if (full) note(t, d * BEAT, m - 12, 0.8);
  }

  // ---- ostinato: short string strokes in sixteenths; builds through bars 7-8, drives bars 9-14, thins out in bar 15 ----
  for (let s = 24 * 4; s < 60 * 4; s++) {
    const t = s * BEAT / 4, c = CHORDS[Math.floor(t / (2 * BAR))], inBeat = s % 4, acc = inBeat === 0;
    let v = t < 32 ? 0.18 + 0.5 * (t - 24) / 8 : t < 56 ? 1 : 1 - (t - 56) / 4.5;
    v *= acc ? 1 : (inBeat === 2 ? 0.62 : 0.48);
    const m = inBeat === 2 ? c.fifth : c.root, f = mtof(m);
    const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(acc ? 2600 : 1700, t); lp.frequency.exponentialRampToValueAtTime(420, t + 0.16);
    const g = G(0, ost); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.009); g.gain.exponentialRampToValueAtTime(v * 0.3, t + 0.11); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    lp.connect(g);
    // the two saws start at different moments before the note, so their phases never line up into a click
    for (const [dt, lead] of [[-8, 0.013 + (s % 7) * 0.0011], [7, 0.021 + (s % 5) * 0.0017]]) osc('sawtooth', f, t - lead, t + 0.26, dt).connect(lp);
  }

  // ---- drums ----
  const burst = (t, dur, type, freq, level, to) => {
    const s = C.createBufferSource(); s.buffer = noise; s.loop = true;
    const fl = C.createBiquadFilter(); fl.type = type; fl.frequency.value = freq;
    const g = G(0, to); g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.0006, t + dur);
    s.connect(fl); fl.connect(g); s.start(t, (t * 0.37) % 3); s.stop(t + dur + 0.02);
  };
  const boom = (t, v, f0 = 118, f1 = 46, len = 1.15) => {            // big low drum: pitch falls, skin noise on the attack
    const o = C.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + 0.13); o.frequency.exponentialRampToValueAtTime(f1 * 0.86, t + len);
    const g = G(0, drums); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    o.connect(g); o.start(t); o.stop(t + len + 0.02);
    const o2 = C.createOscillator(); o2.type = 'sine'; o2.frequency.setValueAtTime(f0 * 2.1, t); o2.frequency.exponentialRampToValueAtTime(f1 * 2.1, t + 0.10);
    const g2 = G(0, drums); g2.gain.setValueAtTime(0, t); g2.gain.linearRampToValueAtTime(v * 0.42, t + 0.003); g2.gain.exponentialRampToValueAtTime(0.0008, t + Math.min(0.42, len * 0.4));
    o2.connect(g2); o2.start(t); o2.stop(t + 0.46);
    burst(t, 0.13, 'lowpass', 1100, v * 0.42, drums);
  };
  const tom = (t, v, f0 = 170) => { boom(t, v * 0.8, f0, f0 * 0.52, 0.5); };
  const tick = (t, v) => burst(t, 0.045, 'highpass', 7000, v, drums);
  const fill = (t, a, b) => { for (let i = 0; i < 4; i++) tom(t + i * BEAT / 4, a + (b - a) * i / 3, 150 + i * 14); };
  for (let bar = 0; bar < 16; bar++) {
    const t = bar * BAR, at = (beat) => t + beat * BEAT;
    if (bar === 0) { boom(at(0), 0.42, 80, 34, 2.4); }
    else if (bar === 1) { /* air */ }
    else if (bar < 4) { boom(at(0), 0.72); boom(at(2), 0.48); }
    else if (bar < 8) { boom(at(0), 0.85); boom(at(2), 0.6); tom(at(3.5), 0.36); if (bar === 7) fill(at(3), 0.3, 0.72); }
    else if (bar < 14) {
      boom(at(0), 1.0); boom(at(1.5), 0.5); boom(at(2), 0.86); tom(at(3), 0.44, 140); boom(at(3.5), 0.55);
      for (const b of [0.5, 1.5, 2.5, 3.5]) tick(at(b), 0.15);
      if (bar === 11 || bar === 13) fill(at(3), 0.34, 0.78);
    }
    else if (bar === 14) { boom(at(0), 1.0); boom(at(2), 0.6); tom(at(3.5), 0.4); }
    else { boom(at(0), 0.82); }
  }
  // impacts: where the full section starts and where the last chord lands
  for (const [t, v] of [[32, 0.75], [56, 0.7]]) { boom(t, v, 72, 27, 3.2); burst(t, 1.6, 'lowpass', 420, v * 0.5, fx); }

  // ---- risers: filtered noise swelling into bar 9 and into the loop point ----
  for (const [t0, t1, v] of [[28.5, 32, 0.5], [60.5, 64, 0.34]]) {
    const s = C.createBufferSource(); s.buffer = noise; s.loop = true;
    const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.1; bp.frequency.setValueAtTime(260, t0); bp.frequency.exponentialRampToValueAtTime(5200, t1);
    const g = G(0, fx); g.gain.setValueAtTime(0.0008, t0); g.gain.exponentialRampToValueAtTime(v, t1 - 0.02); g.gain.linearRampToValueAtTime(0, t1 + 0.05);
    s.connect(bp); bp.connect(g); s.start(t0); s.stop(t1 + 0.1);
  }

  const buf = await C.startRendering();
  // fold the tail back onto the start and normalise the peak
  const n = Math.round(LEN * sr), out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: sr });
  let peak = 0;
  for (let ch = 0; ch < 2; ch++) {
    const a = buf.getChannelData(ch), o = out.getChannelData(ch);
    for (let i = 0; i < n; i++) { o[i] = a[i] + (i + n < a.length ? a[i + n] : 0); const v = Math.abs(o[i]); if (v > peak) peak = v; }
  }
  out.rawPeak = peak;
  if (!solo && peak > 0) { const k = 0.9 / peak; for (let ch = 0; ch < 2; ch++) { const o = out.getChannelData(ch); for (let i = 0; i < n; i++) o[i] *= k; } }
  return out;
}

// A recorded score (ElevenLabs, generated from the same 16-bar plan) is used when the artifact carries it; it is fitted
// to exactly LEN seconds and given short fades at both ends so the loop point does not click. Otherwise the score above
// is synthesised in the browser.
// The trailer plays one recorded track. `lag` is where its bar grid sits (measured from the onsets): the picture's cuts
// fall on the bars when the picture runs `lag` seconds behind the audio. If the file cannot be loaded, the synthesised score
// above (lag 0) plays instead.
export const TRACKS = [
  { url: 'music-a.mp3', label: 'Music', lag: 0.66 },
];
export const LOAD = { p: 0 };   // loading progress of the score, 0..1, for the start button
async function loadRecorded(url, sr = 44100) {
  if (!url) throw new Error('synth');
  const r = await fetch(url, { cache: 'force-cache' });
  if (!r.ok) throw new Error('no recorded score');
  const total = +r.headers.get('content-length') || 0;
  let ab;
  if (r.body && r.body.getReader && total) {
    const rd = r.body.getReader(), parts = []; let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; LOAD.p = Math.max(LOAD.p, Math.min(0.9, 0.9 * got / total)); }
    const u = new Uint8Array(got); let o = 0; for (const c of parts) { u.set(c, o); o += c.length; } ab = u.buffer;
  } else ab = await r.arrayBuffer();
  LOAD.p = Math.max(LOAD.p, 0.92);
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const dec = await new OAC(2, sr, sr).decodeAudioData(ab);
  LOAD.p = Math.max(LOAD.p, 0.97);
  const n = Math.round(LOOP * sr), out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: dec.sampleRate });
  const fi = Math.round(0.012 * dec.sampleRate), fo = Math.round(0.35 * dec.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const a = dec.getChannelData(Math.min(ch, dec.numberOfChannels - 1)), o = out.getChannelData(ch), m = Math.min(Math.round(LEN * sr), a.length);
    for (let i = 0; i < m; i++) o[i] = a[i];
    for (let i = 0; i < fi; i++) o[i] *= i / fi;
    for (let i = 0; i < fo; i++) o[m - 1 - i] *= Math.pow(i / fo, 0.5);
  }
  out.recorded = true;
  return out;
}

// a synthesised score is LEN long: give it the end-card silence too, so every source loops at LOOP
function padTo(b, sec) {
  const n = Math.round(sec * b.sampleRate); if (b.length >= n) return b;
  const o = new AudioBuffer({ numberOfChannels: b.numberOfChannels, length: n, sampleRate: b.sampleRate });
  for (let c = 0; c < b.numberOfChannels; c++) o.getChannelData(c).set(b.getChannelData(c));
  o.recorded = b.recorded; return o;
}

export class Music {
  constructor() { this.ctx = null; this.buf = null; this.promise = null; this.started = false; this.running = false; this.when = 0; this.offset = 0; this.track = 0; this.cache = {}; }
  prepare() {
    if (!this.promise) {
      const k = this.track, url = TRACKS[k].url;
      this.cache[k] = this.cache[k] || loadRecorded(url).catch(() => (this.cache.synth = this.cache.synth || renderScore()));
      this.promise = this.cache[k].then((b) => { b = padTo(b, LOOP); this.buf = b; this.lag = b.recorded ? (TRACKS[k].lag || 0) : 0; return b; });
    }
    return this.promise;
  }
  // switch to another track and keep playing from the same moment of the trailer
  async setTrack(k, at) { this.track = k; this.promise = null; await this.prepare(); if (this.started) { const was = this.running; await this.start(at); if (!was) this.pause(); } }
  // must be called from a user gesture the first time (browsers do not let a page start sound by itself)
  async start(offset = 0) {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'playback' });
      this.gain = this.ctx.createGain(); this.gain.gain.value = 0; this.gain.connect(this.ctx.destination);
    }
    const resumed = this.ctx.resume();
    const buf = await this.prepare(); await Promise.race([resumed, new Promise((r) => setTimeout(r, 2500))]);   // some phones never settle resume()
    if (this.src) { try { this.src.stop(); } catch (e) { /* already stopped */ } }
    const src = this.ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(this.gain);
    this.offset = (((offset + (this.lag || 0)) % LOOP) + LOOP) % LOOP; this.when = this.ctx.currentTime + 0.08;
    src.start(this.when, this.offset); this.src = src;
    this.started = true; this.running = true; this.mute(false);
    if (!this.amb) { const { Ambience } = await import('./ambience.js'); this.amb = new Ambience(this); this.amb.load(); }
    if (this.amb) this.amb.seek(this.time());
  }
  // position in the loop, corrected for the output latency so picture and sound line up
  time() {
    const e = this.ctx.currentTime - (this.ctx.outputLatency || this.ctx.baseLatency || 0) - this.when;
    const p = e <= 0 ? this.offset : (this.offset + e) % LOOP;
    return ((p - (this.lag || 0)) % LOOP + LOOP) % LOOP;     // trailer time
  }
  pause() { if (this.ctx) { this.ctx.suspend(); this.running = false; } }
  resume() { if (this.ctx && this.started) { this.ctx.resume(); this.running = true; } }
  mute(m) { if (!this.ctx) return; const g = this.gain.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(m ? 0 : 0.9, t + 0.35); }
}
