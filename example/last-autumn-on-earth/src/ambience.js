// Ambience under the score: a wind bed that breathes with the gusts (the same gusts that bend the grass and carry the
// leaves), gust swells, distant birds, and whooshes cued to the fast shots of the trailer. Field recordings from Pixabay.
import { gustAt } from './fauna.js';
import { STRIKES, freeStrike } from './storm.js';

const FILES = {
  bed: 'sfx/pb-bed.mp3', air: 'sfx/pb-air.mp3', leaves: 'sfx/pb-leaves.mp3', gust: 'sfx/pb-gust.mp3',
  birds: 'sfx/pb-birds.mp3', birds2: 'sfx/pb-birds2.mp3', gulls: 'sfx/el-gulls.mp3', hawk: 'sfx/pb-hawk.mp3',
  whooshLow: 'sfx/pb-whoosh-low.mp3', swish: 'sfx/pb-swish.mp3', engine: 'sfx/pb-engine.mp3', flyby: 'sfx/pb-flyby.mp3',
  thunder1: 'sfx/pb-thunder1.mp3', thunder2: 'sfx/pb-thunder2.mp3', thunder3: 'sfx/pb-thunder3.mp3', thunder4: 'sfx/pb-thunder4.mp3',
};
// where the loudest moment sits inside each file (s): a cue fires that much early so the peak lands on the cue
const PEAK = { flyby: 1.95,  gust: 0.8, birds: 1.2, birds2: 0.8, gulls: 0.6, hawk: 0.2, wings: 0.9, whoosh: 1.2, whooshBig: 0.45, whooshLow: 0.85, swish: 1.1 };
// trailer cues (trailer time, s): [time, sound, level, pan]
// distant thunder after each lightning strike: the roll reaches us 2-4 s after the flash
const THUNDER_DELAY = [2.6, 3.4, 2.2, 3.8, 3.0, 2.4, 3.2];
const loud = (t) => (t > 34 && t < 44) || (t > 52 && t < 60);   // under the loudest music: quieter, so the sum stays below full scale
const THUNDER = STRIKES.map(([t, az, el, k], i) => { const at = t + THUNDER_DELAY[i % THUNDER_DELAY.length]; return [at, 'thunder' + (1 + i % 4), (0.85 + 0.45 * Math.min(1, k)) * (loud(at) ? 0.4 : 1), (az > 0 ? 0.45 : -0.45)]; });
export const CUES = [
  [5.2, 'hawk', 0.30, 0.5],             // a raptor far off over the plain
  [1.0, 'engine', 0.16, -0.2], [4.6, 'engine', 0.2, 0.1], [2.6, 'gust', 0.35, 0.3],      // the bike far off: a thin turbine whine over the wind
  [7.7, 'whooshLow', 0.55, 0.0],                                                           // pre-lap into the cut
  [8.0, 'flyby', 1.0, 0.3], [7.95, 'engine', 1.35, 0.1], [8.15, 'gust', 0.7, -0.4],        // the chase: tearing past, thrusters roaring, wind rush
  [9.3, 'swish', 0.45, 0.5], [10.6, 'flyby', 0.5, -0.3], [11.1, 'swish', 0.4, -0.5],       // dust and air buffeting the lens
  [12.4, 'whooshLow', 0.5, -0.3],       // crane up over the trees
  [24.6, 'swish', 0.34, 0.6], [25.8, 'swish', 0.28, -0.2], [26.9, 'swish', 0.34, 0.4],   // past the trunks
  [28.6, 'whooshLow', 0.40, -0.4],      // sliding past the globe
  [40.8, 'gulls', 0.55, 0.2], [40.2, 'birds', 0.35, -0.5], [43.2, 'hawk', 0.28, -0.4],   // the flock on the long lens
  [44.3, 'whooshLow', 0.35, 0.5],       // rising arc on the right
  [52.3, 'whooshLow', 0.50, 0.2],       // crane down
  [57.5, 'birds2', 0.40, -0.5], [59.6, 'gulls', 0.30, 0.4],   // far birds over the last shot
].concat(THUNDER);

export class Ambience {
  constructor(music) { this.m = music; this.buf = {}; this.ready = false; this.fired = new Set(); this.lastT = 0; this.nextBirds = 0; this.thunderSlots = new Set(); this.lastGust = -99; this.prevG = 0; }
  async load() {
    if (this.loading) return this.loading;
    const ctx = this.m.ctx;
    this.loading = Promise.all(Object.entries(FILES).map(async ([k, url]) => {
      try { const r = await fetch(url, { cache: 'force-cache' }); if (!r.ok) return; this.buf[k] = await ctx.decodeAudioData(await r.arrayBuffer()); } catch (e) { /* that sound is simply absent */ }
    })).then(() => this._start());
    return this.loading;
  }
  // the wind file gets louder over its last second: make a seamless loop by cross-fading its tail into its head
  _loopBuffer(src, fade = 1.5) {
    const ctx = this.m.ctx, sr = src.sampleRate, F = Math.round(fade * sr), n = src.length - F, out = ctx.createBuffer(src.numberOfChannels, n, sr);
    for (let ch = 0; ch < src.numberOfChannels; ch++) {
      const a = src.getChannelData(ch), o = out.getChannelData(ch);
      for (let i = 0; i < n; i++) o[i] = a[i];
      for (let i = 0; i < F; i++) { const w = i / F; o[i] = a[i] * Math.sqrt(w) + a[n + i] * Math.sqrt(1 - w); }
    }
    return out;
  }
  _start() {
    const ctx = this.m.ctx;
    this.bus = ctx.createGain(); this.bus.gain.value = 1; this.bus.connect(this.m.gain);
    // three long field recordings, each looped with a cross-fade: low wind, wind in dry grass, leaves in the trees
    const loop = (name, pan, offset) => {
      if (!this.buf[name]) return null;
      const src = ctx.createBufferSource(); src.buffer = this._loopBuffer(this.buf[name]); src.loop = true;
      const p = ctx.createStereoPanner(); p.pan.value = pan; src.connect(p);
      src.start(ctx.currentTime, offset % src.buffer.duration); return p;
    };
    this.bedLP = ctx.createBiquadFilter(); this.bedLP.type = 'lowpass'; this.bedLP.frequency.value = 2400; this.bedLP.Q.value = 0.3;
    this.bedG = ctx.createGain(); this.bedG.gain.value = 0; this.bedLP.connect(this.bedG); this.bedG.connect(this.bus);
    const bed = loop('bed', -0.2, 3.0); if (bed) bed.connect(this.bedLP);
    this.airG = ctx.createGain(); this.airG.gain.value = 0; this.airG.connect(this.bus);
    const air = loop('air', 0.35, 7.0); if (air) air.connect(this.airG);
    this.leavesG = ctx.createGain(); this.leavesG.gain.value = 0; this.leavesG.connect(this.bus);
    const lv = loop('leaves', 0.0, 11.0); if (lv) lv.connect(this.leavesG);
    this.ready = true;
  }
  play(name, level, pan = 0, when = 0, rate = 1) {
    const b = this.buf[name]; if (!b || !this.ready) return;
    const ctx = this.m.ctx, s = ctx.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = level; const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
    s.connect(g); g.connect(p); p.connect(this.bus); s.start(Math.max(ctx.currentTime, when));
  }
  // called every frame: T trailer time, wt world time (drives the gusts), trailer = whether the cut is playing
  update(T, wt, trailer) {
    if (!this.ready || !this.m.running) { this.lastT = T; return; }
    const ctx = this.m.ctx, now = ctx.currentTime, g = gustAt(wt);
    if (this.bedG) { this.bedG.gain.setTargetAtTime(0.32 + 0.45 * g, now, 0.35); this.bedLP.frequency.setTargetAtTime(900 + 3200 * g, now, 0.4); }
    if (this.airG) this.airG.gain.setTargetAtTime(0.18 + 0.50 * g, now, 0.3);
    if (this.leavesG) this.leavesG.gain.setTargetAtTime(0.05 + 0.55 * g * g, now, 0.25);   // leaves only really rustle when the gust carries them
    // a gust swell when the wind rises through 0.72, at most every 7 s
    if (g > 0.72 && this.prevG <= 0.72 && wt - this.lastGust > 7) { this.lastGust = wt; this.play('gust', 0.40, (Math.random() - 0.5) * 1.2, now, 0.92 + Math.random() * 0.16); }
    this.prevG = g;
    if (trailer) {
      if (T < this.lastT - 1) this.fired.clear();                       // looped or seeked back
      const ahead = 0.6;
      for (let i = 0; i < CUES.length; i++) {
        const [t, name, lvl, pan] = CUES[i], start = t - (PEAK[name] || 0);
        if (this.fired.has(i) || start < this.lastT - 0.05 || start > T + ahead) continue;
        this.fired.add(i); this.play(name, lvl, pan, now + Math.max(0, start - T));
      }
    } else {
      // free flight: thunder rolling in a few seconds after each strike
      for (const sl of [Math.floor(wt / 10) - 1, Math.floor(wt / 10)]) {
        const st = freeStrike(sl); if (!st || this.thunderSlots.has(sl)) continue;
        const d = 2.5 + (sl % 3) * 1.1;
        if (wt >= st.t + d && wt < st.t + d + 1.5) { this.thunderSlots.add(sl); this.play('thunder' + (1 + ((sl % 4) + 4) % 4), 0.9 + 0.4 * st.k, ((sl % 2) ? 0.4 : -0.4), now); }
      }
    }
    if (!trailer && wt > this.nextBirds) {
      // free camera: far birds now and then
      if (this.nextBirds) this.play(['birds', 'birds2', 'hawk', 'gulls'][Math.floor(Math.random() * 4)], 0.25 + Math.random() * 0.15, (Math.random() - 0.5) * 1.6, now, 0.9 + Math.random() * 0.2);
      this.nextBirds = wt + 11 + Math.random() * 12;
    }
    this.lastT = T;
  }
  // after a seek: only cues ahead of the new position play
  seek(T) { this.fired.clear(); this.lastT = T; }
}
