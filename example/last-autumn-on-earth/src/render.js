// Offline film render (render.html?step=1&render=1): the trailer is deterministic in trailer time, so every output frame
// is built from N sub-frames spread over a 180° shutter (true motion blur and anti-aliasing), converted on the GPU to
// 10-bit 4:2:0 BT.709 and encoded in the page (VP9 profile 2, WebCodecs) into WebM parts that are downloaded and joined
// later. The sound is mixed offline the same way the page plays it (score + ambience cues + gust-driven beds).
import * as THREE from 'three';
import { FSPass, rt } from './core.js';
import { Muxer, ArrayBufferTarget } from 'webm-muxer';
import { Music, LOOP } from './music.js';
import { Ambience } from './ambience.js';
import { worldRate } from './trailer.js';

const ACC_FRAG = /* glsl */`
uniform sampler2D tA, tB; uniform float uW, uFirst;
void main(){ vec3 a = uFirst > 0.5 ? vec3(0.0) : texture(tA, vUv).rgb; o = vec4(a + texture(tB, vUv).rgb*uW, 1.0); }`;
const PACK_COMMON = /* glsl */`
uniform sampler2D tC, tCard; uniform vec2 uSize; uniform float uCard;
vec3 src(vec2 px){
  vec2 uv = vec2((px.x + 0.5)/uSize.x, 1.0 - (px.y + 0.5)/uSize.y);     // memory row 0 = top of the picture
  vec3 c = clamp(texture(tC, uv).rgb, 0.0, 1.0);
  if (uCard > 0.5) { vec4 k = texture(tCard, uv); c = c*(1.0 - k.a) + k.rgb*k.a; }
  return c;
}
float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
uint q10(float v){ return uint(clamp(floor(v + 0.5), 0.0, 1023.0)); }
vec4 bytes(uint a, uint b){ return vec4(float(a & 255u), float(a >> 8u), float(b & 255u), float(b >> 8u))/255.0; }`;
// luma plane: each RGBA8 texel holds two little-endian 16-bit samples (limited range 64..940)
const Y_FRAG = PACK_COMMON + /* glsl */`
void main(){ vec2 f = floor(gl_FragCoord.xy);
  o = bytes(q10(64.0 + 876.0*luma(src(vec2(2.0*f.x, f.y)))), q10(64.0 + 876.0*luma(src(vec2(2.0*f.x + 1.0, f.y))))); }`;
// chroma planes stacked: rows [0, H/2) = Cb, rows [H/2, H) = Cr; each sample is the average of a 2x2 block
const C_FRAG = PACK_COMMON + /* glsl */`
vec3 avg(vec2 c){ vec2 p = c*2.0; return 0.25*(src(p) + src(p + vec2(1.0, 0.0)) + src(p + vec2(0.0, 1.0)) + src(p + vec2(1.0, 1.0))); }
float ch(vec3 c, bool u){ float y = luma(c); return u ? 512.0 + 896.0*(c.b - y)/1.8556 : 512.0 + 896.0*(c.r - y)/1.5748; }
void main(){ vec2 f = floor(gl_FragCoord.xy); float hh = uSize.y*0.5; bool u = f.y < hh; float r = u ? f.y : f.y - hh;
  o = bytes(q10(ch(avg(vec2(2.0*f.x, r)), u)), q10(ch(avg(vec2(2.0*f.x + 1.0, r)), u))); }`;

function wavBlob(buf) {           // 32-bit float PCM: no clipping, the limiter is applied when muxing
  const ch = buf.numberOfChannels, n = buf.length, sr = buf.sampleRate, bytes = n * ch * 4, ab = new ArrayBuffer(44 + bytes), v = new DataView(ab);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 4, true); v.setUint16(32, ch * 4, true); v.setUint16(34, 32, true); s(36, 'data'); v.setUint32(40, bytes, true);
  const d = []; for (let c = 0; c < ch; c++) d.push(buf.getChannelData(c));
  let o = 44, peak = 0;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const x = d[c][i]; peak = Math.max(peak, Math.abs(x)); v.setFloat32(o, x, true); o += 4; }
  return { blob: new Blob([ab], { type: 'audio/wav' }), peak };
}

export function startRender(h) {
  const S = { state: 'ready', frame: 0, total: 0, fps: 0, files: [], log: [], err: null };
  window.__rstat = S;
  const ui = document.createElement('div');
  ui.style.cssText = 'position:fixed;left:16px;top:16px;z-index:9999;font:14px/1.5 ui-monospace,Menlo,monospace;color:#efe6d6;background:rgba(0,0,0,.82);padding:12px 16px;border-radius:8px;max-width:60vw';
  const status = document.createElement('div'); ui.appendChild(status);
  const btns = document.createElement('div'); btns.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;margin-top:10px'; ui.appendChild(btns);
  document.body.appendChild(ui);
  const say = (t) => { S.log.push(t); status.textContent = t; };
  // output folder chosen once by the user (File System Access): every finished file is written straight into it
  const pick = document.createElement('button'); pick.textContent = '📁 Choose output folder';
  pick.style.cssText = 'font:16px ui-monospace,Menlo,monospace;padding:14px 20px;background:#357;color:#fff;border:0;border-radius:6px;cursor:pointer;margin-top:10px';
  pick.onclick = async () => { try { S.dir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'render-out' }); pick.textContent = '📁 → ' + S.dir.name; pick.style.background = '#386'; S.dirName = S.dir.name; } catch (e) { S.dirErr = String(e); } };
  ui.appendChild(pick);
  const addFile = async (name, blob) => {
    if (S.dir) { try { const fh = await S.dir.getFileHandle(name, { create: true }), w = await fh.createWritable(); await w.write(blob); await w.close(); S.saved = (S.saved || []).concat(name); } catch (e) { S.saveErr = String(e); } }
    S.files.push({ name, size: blob.size }); (window.__rblobs = window.__rblobs || {})[name] = blob;
    const b = document.createElement('button'); b.textContent = '⬇ ' + name + ' (' + (blob.size / 1048576).toFixed(0) + ' MB)';
    b.dataset.file = name; b.style.cssText = 'font:16px ui-monospace,Menlo,monospace;padding:14px 20px;background:#c43;color:#fff;border:0;border-radius:6px;cursor:pointer';
    b.onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); b.style.background = '#386'; b.textContent = '✓ ' + name; };
    btns.appendChild(b);
  };
  say('render mode ready');

  // world time at trailer time T (the world slows down in the speed ramp; the camera does not)
  const time0 = h.getTime();
  const wtTable = (() => { const n = Math.ceil(LOOP * 240) + 2, a = new Float64Array(n); let w = time0; for (let i = 0; i < n; i++) { a[i] = w; w += worldRate(i / 240) / 240; } return a; })();
  const wtAt = (T) => { const x = T * 240, i = Math.min(wtTable.length - 2, Math.floor(x)); return wtTable[i] + (wtTable[i + 1] - wtTable[i]) * (x - i); };

  async function audio({ sr = 48000 } = {}) {
    say('audio: mixing offline…');
    const ctx = new OfflineAudioContext(2, Math.ceil(LOOP * sr), sr);
    const gain = ctx.createGain(); gain.gain.value = 0.9; gain.connect(ctx.destination);
    const mus = new Music(); const buf = await mus.prepare();
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(gain); src.start(0, mus.lag || 0);
    const amb = new Ambience({ ctx, gain, running: true }); await amb.load();
    const RATE = 50;
    for (let k = 1; k <= Math.floor(LOOP * RATE); k++) { const T = k / RATE; ctx.suspend(T).then(() => { amb.update(T, wtAt(T), true); ctx.resume(); }); }
    amb.update(0, wtAt(0), true);
    const out = await ctx.startRendering();
    const { blob, peak } = wavBlob(out);
    S.audioPeak = peak; await addFile('last-autumn-audio.wav', blob);
    say('audio ready, peak ' + (20 * Math.log10(peak)).toFixed(2) + ' dBFS');
    return peak;
  }

  async function video(o = {}) {
    const W = o.W || 3840, H = o.H || 1646, N = o.N || 8, FPS = 24, shutter = o.shutter ?? 0.5, from = o.from || 0, to = Math.min(o.to ?? LOOP, LOOP);
    const segF = Math.round((o.seg || 24) * FPS), bitrate = o.bitrate || 150e6, codecs = ['vp09.02.51.10.01.01.01.01.00', 'vp09.02.51.10'];
    let codec = null; for (const c of codecs) { const r = await VideoEncoder.isConfigSupported({ codec: c, width: W, height: H, bitrate, framerate: FPS }).catch(() => ({ supported: false })); if (r.supported) { codec = c; break; } }
    if (!codec) throw new Error('VP9 profile 2 encoding not supported');
    h.size(W, H); h.post.mbCap = 64; h.setFill(1 / N);
    const R = h.renderer, out = rt(W, H), acc = [rt(W, H), rt(W, H)];
    const byte = { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const yRT = rt(W / 2, H, byte), cRT = rt(W / 4, H, byte);
    const accP = new FSPass(ACC_FRAG, { tA: { value: null }, tB: { value: null }, uW: { value: 1 / N }, uFirst: { value: 1 } });
    const uni = () => ({ tC: { value: null }, tCard: { value: null }, uSize: { value: new THREE.Vector2(W, H) }, uCard: { value: 0 } });
    const yP = new FSPass(Y_FRAG, uni()), cP = new FSPass(C_FRAG, uni());
    const card = document.createElement('canvas'); card.width = W; card.height = H; const cx = card.getContext('2d');
    const cardTex = new THREE.CanvasTexture(card); cardTex.colorSpace = THREE.NoColorSpace; cardTex.minFilter = THREE.LinearFilter; cardTex.generateMipmaps = false;
    const yuv = new Uint8Array(W * H * 3);   // I420P10: Y (W*H*2 bytes) + U + V (W*H/2 bytes each)
    const drawCard = () => {
      if (h.endcard.style.visibility !== 'visible') return false;
      const fr = h.frameEl.getBoundingClientRect(), k = W / fr.width;
      cx.clearRect(0, 0, W, H);
      for (const el of h.endcard.children) {
        const cs = getComputedStyle(el), op = parseFloat(el.style.opacity || cs.opacity || '0'); if (!(op > 0.001)) continue;
        const r = el.getBoundingClientRect(), x0 = (r.left - fr.left) * k, y0 = (r.top - fr.top) * k, w = r.width * k, hh = r.height * k;
        cx.globalAlpha = op;
        if (!el.textContent.trim()) { cx.fillStyle = cs.backgroundColor; cx.fillRect(x0, y0, w, Math.max(1, hh)); continue; }
        const ls = parseFloat(cs.letterSpacing) || 0;
        const lines = el.innerText.split('\n'); const lh = hh / lines.length;
        cx.font = cs.fontWeight + ' ' + (parseFloat(cs.fontSize) * k) + 'px ' + cs.fontFamily; cx.letterSpacing = (ls * k) + 'px';
        cx.fillStyle = cs.color; cx.textAlign = 'center'; cx.textBaseline = 'middle';
        lines.forEach((ln, j) => cx.fillText(cs.textTransform === 'uppercase' ? ln.toUpperCase() : ln, x0 + w / 2 + ls * k / 2, y0 + lh * (j + 0.5)));
      }
      cx.globalAlpha = 1; cardTex.needsUpdate = true; return true;
    };
    let mux = null, segStart = -1, part = 0, err = null;
    const newMux = () => { mux = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'V_VP9', width: W, height: H, frameRate: FPS }, firstTimestampBehavior: 'offset' }); };
    const enc = new VideoEncoder({ output: (chunk, meta) => mux.addVideoChunk(chunk, meta), error: (e) => { err = e; S.err = String(e); } });
    const Qz = o.q ?? 10;   // constant quantizer (VP9 0..63, lower = better); null -> variable bitrate
    enc.configure(Qz === null ? { codec, width: W, height: H, bitrate, bitrateMode: 'variable', framerate: FPS, latencyMode: 'quality' } : { codec, width: W, height: H, bitrateMode: 'quantizer', framerate: FPS, latencyMode: 'quality' });
    const closeSeg = async () => { await enc.flush(); mux.finalize(); part++; await addFile('last-autumn-part' + String(part).padStart(2, '0') + '.webm', new Blob([mux.target.buffer], { type: 'video/webm' })); mux = null; };
    const f0 = Math.round(from * FPS), f1 = Math.round(to * FPS);
    S.total = f1 - f0; S.state = 'rendering'; const tStart = performance.now();
    let simT = h.getT();
    for (let i = f0; i < f1; i++) {
      if (err) throw err;
      if (mux === null) { newMux(); segStart = i; }
      const t0 = i / FPS;
      for (let k = 0; k < N; k++) {
        const ts = t0 + (k + 0.5) / N * shutter / FPS;
        h.setOut(out); h.step(Math.max(0, ts - simT)); simT = ts;
        accP.u.tA.value = acc[0].texture; accP.u.tB.value = out.texture; accP.u.uFirst.value = k === 0 ? 1 : 0; accP.render(R, acc[1]); acc.reverse();
      }
      const hasCard = drawCard();
      for (const p of [yP, cP]) { p.u.tC.value = acc[0].texture; p.u.tCard.value = cardTex; p.u.uCard.value = hasCard ? 1 : 0; }
      yP.render(R, yRT); cP.render(R, cRT);
      await R.readRenderTargetPixelsAsync(yRT, 0, 0, W / 2, H, yuv.subarray(0, W * H * 2));
      await R.readRenderTargetPixelsAsync(cRT, 0, 0, W / 4, H, yuv.subarray(W * H * 2));
      const vf = new VideoFrame(yuv, { format: 'I420P10', codedWidth: W, codedHeight: H, timestamp: Math.round((i - segStart) * 1e6 / FPS), duration: Math.round(1e6 / FPS),
        colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } });
      enc.encode(vf, Qz === null ? { keyFrame: i === segStart || (i - segStart) % 48 === 0 } : { keyFrame: i === segStart || (i - segStart) % 48 === 0, vp9: { quantizer: Qz } }); vf.close();
      while (enc.encodeQueueSize > 4) await new Promise((r) => enc.addEventListener('dequeue', r, { once: true }));
      S.frame = i - f0 + 1; const el = (performance.now() - tStart) / 1000; S.fps = S.frame / el; S.eta = (S.total - S.frame) / S.fps;
      if (S.frame % 6 === 0) say('video ' + S.frame + '/' + S.total + ' · ' + (el / S.frame).toFixed(2) + ' s/frame · ETA ' + (S.eta / 60).toFixed(1) + ' min · part ' + (part + 1));
      if (i - segStart + 1 >= segF) await closeSeg();
    }
    if (mux) await closeSeg();
    enc.close(); S.state = 'done'; say('video done: ' + S.total + ' frames in ' + ((performance.now() - tStart) / 60000).toFixed(1) + ' min');
  }
  return { audio, video, S };
}
