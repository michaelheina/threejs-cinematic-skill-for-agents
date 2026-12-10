# Last Harbor — example scene

A 56-second real-time sci-fi trailer in three.js r187: a domed station hanging above a night sea of clouds, its
engines firing into the deck, a planet with city lights overhead and small ships coming and going. Built from one
reference image with the [threejs-cinematic-scenes](../../skills/threejs-cinematic-scenes/) skill, over 15 review
rounds with the director.

Live: https://www.michaelheina.com/lab/last-harbor/ ·
Video: [1080p MP4](https://www.michaelheina.com/lab/last-harbor/last-harbor-1080p.mp4)

![Reference and the trailer's hero frame](../../docs/images/last-harbor-reference-vs-frame.jpg)

## Build and run

```bash
npm install
npm run build          # src/ -> dist/index.html (one file; three.js is loaded from jsDelivr)
npx serve dist         # or any static server
```
Open the page and press play. Keys: Space play/pause, M sound, F fullscreen, C free camera, ←/→ previous/next shot,
Q quality (auto / full). The Cyrillic letters on the same keys work too.

### Sound

Everything you hear was generated with ElevenLabs and is included:

- `audio/music__20261204_183212.mp3` — the score ("Ambient"), composed to an 11-section plan whose sections land on the
  cuts; the cuts were then moved onto the beats librosa found in the track.
- `audio/sfx_*.mp3` — whoosh, distant thunder, high-altitude wind, engine roar bed, station hum, reverse suck, engine
  surge, shuttle fly-by.
- `audio/mix.py` — mixes the score with the effects on the cut points (beds per shot, cues with pan, soft limiter,
  −1 dBFS ceiling) into `dist/mix-ambient.mp3`. Needs Python 3, numpy and ffmpeg:
  `python3 audio/mix.py`.

## Code map

| File | What it does |
|---|---|
| `src/main.js` | renderer, layout, trailer clock, per-shot settings (mist, motion blur), UI, distant city lights, the frame loop |
| `src/core.js` | fullscreen passes, shared uniforms `U`, `patch()` for every material, world constants |
| `src/glsl.js` | noise, the night atmosphere (haze, horizon glow and its hot core, the planet's night side) |
| `src/sky.js` | stars, Milky Way, the planet with city lights and rim, environment map |
| `src/clouds.js` | the cloud sea under the camera: raymarched deck, tops below the station, temporal accumulation, afterburner jets, the jets' blue light inside the clouds |
| `src/station.js` | the hero: lathe hull with panel / louvre / rust / soot shaders and an art-directed wear patch, dome pipes, galleries, truss deck, arms, engines, pods, masts, beacons |
| `src/shuttle.js` | the transport passing far behind the station and parked by the planet in the last shot |
| `src/traffic.js` | six small craft flying, arriving and leaving — each a pure function of trailer time |
| `src/events.js` | lightning flashes in the deck, engine throttle over the trailer |
| `src/post.js` | the post chain: AO, DOF, motion blur, bloom, streaks, film pass and the night grade |
| `src/trailer.js` | the shot table: cameras, lenses, focus, motion blur, mist per shot; cut times |
| `src/music.js` | the score player and the audio clock |
| `src/render.js` | offline frame-by-frame render with WebCodecs (VP9 10-bit), auto mode, start/end time |
| `tools/build.mjs` | bundles `src/` into `dist/index.html` |
| `tools/cams.mjs`, `tools/seq.mjs`, `tools/flick.mjs` | headless stills by trailer time, stepped sequences, flicker maps |
| `tools/measure.py` | colour match against the reference: zone means, luminance percentiles, saturation |
| `tools/audio.mjs`, `tools/evalp.mjs` | headless audio capture; evaluate an expression in the page |
| `tools/autorender-test.mjs` | checks the auto-render page end to end at a tiny size |

## Shot list

Cut to the beats of the score: 20 s of pure ambient, then a hit every ~4.02 s; the last note ends at 48.3 s and the end
card rises out of black. Every cut changes the shot size.

| # | Time | Shot | Notes |
|---|---|---|---|
| 1 | 0–8.1 | planet | out of black on the planet, tilt down to the cloud sea and the far station; already moving on the first frame |
| 2 | 8.1–12.1 | hull | long lens along the drum |
| 3 | 12.1–16.1 | pass | side view; the transport streaks past far behind (fly-by panned left to right) |
| 4 | 16.1–20.2 | skim | low over the clouds towards the station |
| 5 | 20.2–24.2 | under | first hit, under the belly, arms and engines |
| 6 | 24.2–28.3 | mast | crane along a lattice mast, long lens |
| 7 | 28.3–32.3 | impact | the jets entering the clouds |
| 8 | 32.3–36.3 | orbit | the climax, afterburners up |
| 9 | 36.3–40.3 | top | over the dome |
| 10 | 40.3–48.3 | hero | the reference frame, push-in and fade |

## Offline render

Real-time playback is the preview; the film is rendered frame by frame. Open the page with `?render=1` (or set
`window.__RENDER_PAGE = true` in a copy of `dist/index.html`) in desktop Chrome on a machine with a GPU, from `file://`
or `https://` (WebCodecs needs a secure context):

- `?W=3840&H=1646` size, `&N=8` sub-frames per frame (180° shutter motion blur), `&q=10` VP9 quantizer,
  `&from=` / `&to=` seconds.
- One click picks an output folder; the film is written as `last-harbor-partNN.webm` (VP9 profile 2, 10-bit).
- Auto mode (`window.__RENDER_AUTO = true`): starts by itself and saves one file through the browser's download. It
  runs once per page: a tab Chrome restores after a restart does not start a render again.
- Keep the render tab in front: Chrome slows a hidden tab down (the read-back is synchronous to avoid timer throttling,
  but the GPU still gets less time).
- To fix something only at the end (a title), render from a few seconds before it and splice the two renders where
  the frame is fully black.

Finishing with ffmpeg (one pass, frames and sound together):
```bash
ffmpeg -i last-harbor-part01.webm -i dist/mix-ambient.mp3 -map 0:v -map 1:a -vf fps=24,format=yuv420p \
  -c:v libx264 -preset fast -crf 16 -c:a aac -b:a 320k -movflags +faststart last-harbor-4k.mp4
```
4K at 8 sub-frames took about 11 minutes on an M2 Max.

## Headless testing

Requires Chrome or Chromium (`CHROME_PATH=/path/to/chrome`). Software rendering (SwiftShader) is slow but deterministic.

```bash
echo '[{"name":"hero","tt":46.8},{"name":"orbit","tt":34.0}]' > shots.json
node tools/cams.mjs out/test shots.json 1920 822
python3 tools/measure.py reference.png out/test_hero.png
node tools/seq.mjs out/seq "tt=30" 48 0.041667 960 411 && node tools/flick.mjs out/seq
```

## URL debug parameters

`tt=` trailer time · `step=1` manual stepping · `free` free camera · `exp=` exposure · `key=` `rim=` `env=` lights ·
`glow=` `glowk=` horizon glow · `mist=` jet-lit haze · `jetp=` jet throttle · `fx=` grain,streak,CA,distortion ·
`grain=` `streak=` · `msaa=` · `scale=` `maxpix=` resolution · `halfclouds` · `cdbg=` cloud debug · `look=` ·
`noao` `nosky` `nostat` `nobeac` `nogeo` `noheat` `noshut` `nofade` — switch parts off to isolate a problem.

## License

MIT, see the repository root. Score and sound effects: ElevenLabs (generated for this project).
