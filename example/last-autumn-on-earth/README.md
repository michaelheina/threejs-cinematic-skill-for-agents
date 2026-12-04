# Last Autumn on Earth — example scene

A 64-second real-time sci-fi trailer in three.js r187, built with the
[threejs-cinematic-scenes](../../skills/threejs-cinematic-scenes/) skill.
Live: https://www.michaelheina.com/lab/last-autumn-on-earth/

## Build and run

```bash
npm install
npm run build          # src/ -> dist/index.html (one file; three.js is loaded from jsDelivr)
npx serve dist         # or any static server
```
Open the page, choose *Watch with sound*. Keys: Space play/pause, M sound, C free camera, F fullscreen, ←/→ seek.

### Sound

`dist/music-a.mp3` (ElevenLabs Music) is included. The ambience and effects came from Pixabay, whose license does not
allow redistributing the files on their own, so `dist/sfx/` is empty here. The page plays without them; to restore the
full mix, add your own files with these names: `el-gulls, pb-air, pb-bed, pb-birds, pb-birds2, pb-engine, pb-flyby,
pb-gust, pb-hawk, pb-leaves, pb-swish, pb-thunder1…4, pb-whoosh-low` (`.mp3`). The live demo has the full sound.

## Code map

| File | What it does |
|---|---|
| `src/main.js` | renderer, layout, trailer clock, per-shot settings, UI, the frame loop |
| `src/core.js` | fullscreen passes, shared uniforms `U`, `patch()` for every material, sun colour from transmittance |
| `src/glsl.js` | noise, the atmosphere model (haze, height fog, cloud shadows) shared by all materials |
| `src/post.js` | the post chain: AO, volumetrics, DOF, motion blur, bloom, streaks, ghosts, god rays, film pass |
| `src/sky.js` | volumetric clouds into a per-shot sky buffer, altocumulus deck, cirrus, environment map |
| `src/terrain.js` | height function, log-polar mesh, baked light, rock strata, snow, outcrops |
| `src/flora.js` | trees (ez-tree), crown self-shadowing, grass, falling leaves |
| `src/tower.js` | the hero tower: lathe geometry, panel/weathering/rust shaders, metal |
| `src/hoverbike.js` | rider, bike, cape, afterburner flames, dust |
| `src/fauna.js`, `src/boids.js` | birds and flocks |
| `src/devil.js` | raymarched dust devil |
| `src/ground.js` | pebbles and scrub along the chase |
| `src/trailer.js` | the shot table (cameras, lenses, focus, per-shot look) |
| `src/music.js`, `src/ambience.js`, `src/storm.js` | music clock, ambience beds and cues, lightning and thunder |
| `src/render.js` | offline frame-by-frame 4K render with WebCodecs |
| `tools/` | `build.mjs`; headless test tools `cams.mjs`, `seq.mjs`, `flick.mjs` |

## Shot list

| # | Time | Shot | Notes |
|---|---|---|---|
| 1 | 0–8 | wide | the plain, a dust devil, the rider far off |
| 2 | 8–12 | chase | behind the hoverbike, motion blur ×4.2, rack focus to the tower |
| 3 | 12–16 | crane up | rising over the trees to the tower |
| 4 | 16–20 | trunk | long lens up the tower |
| 5 | 20–24 | orbit | fast orbit round the boosters |
| 6 | 24–28 | track | through autumn trees, heavy foreground defocus |
| 7 | 28–34 | globe | sideways past the globe |
| 8 | 34–40 | spiral | the climax: storm breaks, god rays ramp up |
| 9 | 40–44 | flock | long lens on the flock, the sunlit tower behind it; the world slows to a third |
| 10 | 44–52 | orbit right | backlit tower |
| 11 | 52–56 | crane down | |
| 12 | 56–64 | home | dolly-zoom finale into the end card |

## Headless testing

Requires Chrome or Chromium (`CHROME_PATH=/path/to/chrome` to pick a binary). Software rendering (SwiftShader) is slow
but deterministic.

```bash
# stills at trailer times; "dt" steps one real frame first so motion blur shows
echo '[{"name":"spiral","tt":35.0},{"name":"orbit","tt":22.0,"dt":0.041667}]' > shots.json
node tools/cams.mjs out/test shots.json 1920 822

# a stepped sequence (motion, cuts, flicker) and a flicker map
node tools/seq.mjs out/seq "tt=20" 48 0.041667 960 411   # 2 s of the orbit shot from 0:20
node tools/flick.mjs out/seq
```

## URL debug parameters

`sunel=` `sunaz=` sun elevation/azimuth · `vol=` volumetric strength · `voldbg=1` volumetric terms in false colour ·
`shaft=` `shth=` god rays · `exp=` exposure · `punch=` · `grade=` · `fx=` grain,streak,CA,distortion ·
`hullmetal=` `hullrough=` `hullspec=` `hullenv=` tower metal · `alto=` `altol=` second cloud deck ·
`heat=` `shim=` heat haze · `nobikeshadow` · `bikeT=` · `motes=1` · `step=1` · `render=1` (offline render).

## Version history

See [CHANGELOG.md](CHANGELOG.md).
