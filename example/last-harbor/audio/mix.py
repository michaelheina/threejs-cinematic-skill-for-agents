#!/usr/bin/env python3
# Mixes the score with the sound effects on the cut points of the trailer -> dist/mix-ambient.mp3 (numpy + ffmpeg).
# usage: python3 audio/mix.py [score.mp3] [out.mp3]
# Mix the ElevenLabs score with the sound design, cut to the trailer clock -> mix.mp3 (56.0 s, 48 kHz stereo)
import numpy as np, subprocess, sys
import os
os.chdir(os.path.dirname(os.path.abspath(__file__)))   # the cue files live next to this script
SRC = sys.argv[1] if len(sys.argv) > 1 else 'music__20261204_183212.mp3'   # the ElevenLabs 'Ambient' score
DST = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else '../dist/mix-ambient.mp3'
SR = 48000; LOOP = 56.0; N = int(LOOP * SR)
def load(f):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()
db = lambda d: 10 ** (d / 20)
music = load(SRC)[:N]
out = np.zeros((N, 2), np.float32); out[:len(music)] += music
F = {k: load(v) for k, v in dict(whoosh='sfx_deep__20261204_182521.mp3', thunder='sfx_dista_20261204_182529.mp3', wind='sfx_high__20261204_182535.mp3',
     jets='sfx_huge__20261204_182525.mp3', hum='sfx_massi_20261204_182531.mp3', rev='sfx_rever_20261204_182541.mp3', surge='sfx_rocke_20261204_182539.mp3', fly='sfx_small_20261204_182523.mp3').items()}
def env(pts, n=N):   # piecewise-linear gain in dB over trailer time
    t = np.arange(n) / SR; ts = [p[0] for p in pts]; vs = [db(p[1]) if p[1] > -90 else 0 for p in pts]
    return np.interp(t, ts, vs).astype(np.float32)[:, None]
def bed(buf, pts, xf=0.5):   # loop a bed with crossfades, then shape it
    L = len(buf); x = int(xf * SR); seg = buf.copy(); fade = np.linspace(0, 1, x, dtype=np.float32)[:, None]
    res = np.zeros((N + L, 2), np.float32); p = 0
    while p < N:
        s = seg.copy(); s[:x] *= fade; s[-x:] *= fade[::-1]; res[p:p + L] += s; p += L - x
    out[:] += res[:N] * env(pts)
def cue(buf, t, gain, pan=0.0, rate=1.0, fadein=0.01):
    b = buf
    if rate != 1.0:
        idx = np.arange(0, len(b) - 1, rate); b = np.stack([np.interp(idx, np.arange(len(b)), b[:, c]) for c in range(2)], 1).astype(np.float32)
    b = b * db(gain); fi = int(fadein * SR); b[:fi] *= np.linspace(0, 1, fi)[:, None]
    b[:, 0] *= min(1, 1 - pan); b[:, 1] *= min(1, 1 + pan)
    s = int(t * SR); e = min(N, s + len(b))
    if e > s: out[s:e] += b[:e - s]
# cut points of the trailer (seconds): planet | hull | pass | skim | under | mast | impact | orbit | top | hero | end
C = [0, 8.09, 12.11, 16.13, 20.15, 24.23, 28.27, 32.26, 36.27, 40.26, 48.3]
# beds: high-altitude wind, the roar of the jets following the shot, the hum of the station in the close shots
bed(F['wind'], [(0, -99), (1.5, -30), (8.0, -30), (8.2, -36), (12.1, -32), (20.1, -32), (20.2, -36), (36.2, -36), (36.3, -30), (52, -30), (55.8, -99)])
bed(F['jets'], [(0, -99), (5, -42), (8.0, -34), (8.2, -36), (12.0, -36), (12.2, -31), (16.0, -30), (16.2, -28), (20.0, -25), (20.2, -20), (24.1, -19), (24.3, -27), (28.1, -26), (28.3, -20), (32.1, -18), (32.3, -15), (36.1, -16), (36.3, -27), (40.1, -27), (40.3, -27), (46, -28), (50, -36), (55, -99)])
bed(F['hum'], [(7.9, -99), (8.2, -24), (12.0, -24), (12.15, -99), (24.1, -99), (24.4, -28), (28.1, -28), (28.3, -99)])
# whooshes pre-lapping into cuts
for t, g, p in [(8.09 - 1.9, -11, -0.3), (36.27 - 1.9, -15, 0.3), (40.26 - 1.9, -16, 0.0)]: cue(F['whoosh'], t, g, p)
cue(F['rev'], 20.15 - 1.55, -13); cue(F['rev'], 32.26 - 1.55, -14)
# the shuttle streaking past far behind the station (shot 'pass'), panned left to right with it
def cue_pan(buf, t, gain, p0, p1, fadein=0.3):
    b = buf * db(gain); n = len(b); fi = int(fadein * SR); b[:fi] *= np.linspace(0, 1, fi)[:, None]
    pan = np.linspace(p0, p1, n)[:, None]; b[:, :1] *= np.clip(1 - pan, 0, 1); b[:, 1:] *= np.clip(1 + pan, 0, 1)
    s = int(t * SR); e = min(N, s + n); out[s:e] += b[:e - s]
cue_pan(F['fly'], 11.6, -9, -0.85, 0.85)
# the jets roaring up into the climax
cue(F['surge'], 32.2, -33, fadein=0.02)   # v14: 20x quieter (-26 dB): its hiss cut through at 32-33 s
# thunder after the flashes (light first, sound later), pitched for distance
for t, g, p, r in [(3.6 + 1.9, -14, -0.5, 0.9), (13.0 + 2.3, -24, 0.5, 0.85), (18.2 + 1.6, -20, -0.3, 0.95), (29.4 + 0.9, -15, 0.1, 1.0), (34.6 + 1.8, -18, 0.4, 0.9), (38.1 + 2.2, -17, -0.5, 0.85), (43.2 + 2.0, -20, -0.4, 0.9)]: cue(F['thunder'], t, g, p, r, 0.05)
# master: gentle soft-knee limiter, -1 dBFS ceiling, fade at the loop end
out[int(55.6 * SR):] *= np.linspace(1, 0, N - int(55.6 * SR))[:, None]
pk = np.abs(out).max(); out /= max(pk, 1e-6); out *= db(-0.5)
out = np.tanh(out * 1.25) / np.tanh(1.25) * db(-1.0)
print('peak before', round(20 * np.log10(pk), 2), 'dB')
pcm = (np.clip(out, -1, 1) * 32767).astype('<i2').tobytes()
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '2', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '192k', DST], input=pcm)
for s in range(0, 56, 2): seg = out[s * SR:(s + 2) * SR].mean(1); print(f"{s}:{20*np.log10(np.sqrt((seg**2).mean())+1e-9):.0f}", end=' ')
print()
