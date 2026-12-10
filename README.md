# Three.js Cinematic Skill for Agents

**Give an AI agent a picture — get back a real-time cinematic scene in three.js.**

An open skill for coding agents (Claude, Codex, Cursor and others) that turns a reference image into a scene that reads
as *filmed through a cine lens*, not rendered by a game engine: film-lens post chain, golden-hour atmosphere, volumetric
clouds and god rays, weathered hero materials, camera language, shots cut to music, sound, testing and a frame-by-frame
4K render.

[![Last Autumn on Earth — real-time three.js trailer](docs/images/hero.jpg)](https://www.michaelheina.com/lab/last-autumn-on-earth/)

▶ **Live demo:** [michaelheina.com/lab/last-autumn-on-earth](https://www.michaelheina.com/lab/last-autumn-on-earth/) —
a 64-second trailer rendered live in your browser (use a laptop or desktop with a decent GPU; works on phones too).

🎬 **Watch the trailer:** [1080p MP4, 71 s with the end card](https://www.michaelheina.com/lab/last-autumn-on-earth/last-autumn-on-earth-1080p.mp4) —
the same page rendered offline frame by frame in 4K (8 sub-frames per frame, true motion blur) and encoded with ffmpeg.

### Second example: Last Harbor

[![Last Harbor — real-time three.js trailer](docs/images/last-harbor-hero.jpg)](https://www.michaelheina.com/lab/last-harbor/)

A domed station above a night sea of clouds, recreated from one reference image and matched to it zone by zone over
fifteen review rounds. ▶ **Live:** [michaelheina.com/lab/last-harbor](https://www.michaelheina.com/lab/last-harbor/) ·
🎬 **Video:** [1080p MP4, 56 s](https://www.michaelheina.com/lab/last-harbor/last-harbor-1080p.mp4) ·
📁 **Source:** [`example/last-harbor/`](example/last-harbor/)

![Reference image and the real-time frame](docs/images/last-harbor-reference-vs-frame.jpg)

---

## What's inside

| Folder | What it is |
|---|---|
| [`skills/threejs-cinematic-scenes/`](skills/threejs-cinematic-scenes/) | **The skill**: `SKILL.md` (workflow, rules, defaults) + `references/` (post chain, clouds, terrain, materials, vehicles, trailer & sound, testing, AI-reference loop, offline render, bug catalogue) |
| [`example/last-autumn-on-earth/`](example/last-autumn-on-earth/) | **The full source of the first demo**: a 12-shot daylight trailer built with this skill — ~4,500 lines of three.js r187 + GLSL, build and headless test tools · [live](https://www.michaelheina.com/lab/last-autumn-on-earth/) |
| [`example/last-harbor/`](example/last-harbor/) | **The second demo**: a 10-shot night trailer from a reference image — cloud sea under the camera, afterburner jets lighting the clouds, a weathered hero station, distant traffic, colour matched to the reference by measurement; ~3,600 lines, the ElevenLabs score and effects with the mix script · [live](https://www.michaelheina.com/lab/last-harbor/) |
| [`docs/images/`](docs/images/) | Stills and before/after comparisons used below |

Every number in the skill was tuned on these productions over many review rounds with a director — start from those
values, not from three.js defaults.

![The 12 shots of the trailer](docs/images/shots.jpg)

---

## Quick start

### 1. Install the skill

**Claude Code**
```bash
git clone https://github.com/michaelheina/threejs-cinematic-skill-for-agents
cp -r threejs-cinematic-skill-for-agents/skills/threejs-cinematic-scenes ~/.claude/skills/
```

**claude.ai** — zip the `skills/threejs-cinematic-scenes` folder and upload it in *Settings → Capabilities → Skills*.

**Codex, Cursor and other agents** — copy the folder into your project and add one line to `AGENTS.md`
(or the agent's rules file):
```
For cinematic three.js work, follow skills/threejs-cinematic-scenes/SKILL.md and its references.
```

### 2. Ask

Attach an image and write, for example:

> Recreate this image as a cinematic real-time three.js scene using the threejs-cinematic-scenes skill.
> 21:9, golden hour, slow push-in, film grain. Deliver one HTML page.

> Using the cinematic skill, turn this concept art into a 40-second trailer with 8 shots cut to music.

> Here is my three.js scene. Run the skill's look-dev audit and fix what makes it look like a game.

Tell the agent up front: aspect ratio, still vs. camera move vs. trailer, length, music or not, and the hardware it must
run on.

### 3. What the agent will do

1. Read the reference (lens, sun, atmosphere, palette, scale cues) and send a short look brief.
2. Scaffold the project with the full film post chain from day one.
3. Block the world at the hero camera — terrain, sky, atmosphere, sun, then the hero, vegetation, life.
4. Render check frames after every step, compare with the reference side by side, fix.
5. Optionally ask image models to repaint its frames as live-action stills and implement the differences.
6. Shots, music, sound, UI; verify motion with stepped frame sequences; publish.

---

## Techniques covered

- **Film/lens post chain**: MSAA, fixed-noise SAO, volumetric shadowed in-scattering, oval anamorphic bokeh,
  depth-aware reprojection motion blur, bloom, subtle anamorphic streaks and ghosts, god rays, distortion, chromatic
  aberration, halation, Hable filmic curve, split-tone grade, film grain.
- **Sky**: raymarched volumetric cumulus in a per-shot sky buffer, octave multiple scattering with a silver lining,
  a second altocumulus deck, cirrus, per-shot storms and lightning, cloud shadows matching the visible clouds.
- **Light**: sun colour from atmospheric transmittance by sun height — golden hour without hand tinting.
- **Terrain & vegetation**: log-polar terrain with baked sun shadows, bedded strata, snow line, alpha-to-coverage
  foliage with crown self-shadowing, falling leaves, scrub.
- **Hero materials**: panel shaders, rain-wash weathering, rust bleeds, metal that reads as metal without glare.
- **Life & effects**: boids, raymarched afterburner flames, dust trails, cloth, a raymarched dust devil.
- **Camera**: per-shot lenses, rack focus in dioptres, focus breathing, operator's hand, dolly zoom.
- **Trailer**: shots cut to the bars of the score, the audio clock as master clock, end card, ambience.
- **Testing**: headless Chrome stills by trailer time, stepped sequences, flicker maps, A/B crops, a bug catalogue.
- **Offline render**: frame-by-frame 4K with sub-frame motion blur, WebCodecs encode, a one-shot auto-render page,
  re-rendering only the tail and splicing it, ffmpeg finishing.
- **Night scenes** (Last Harbor): a cloud sea below the camera with tops held under the hero, temporal accumulation of
  raymarched clouds, light from engine jets inside the clouds, per-shot haze, a narrow hot glow on the horizon, sodium
  lamps with streaks, distant craft as pure functions of time.
- **Matching a reference by measurement**: zone means, luminance percentiles and saturation against the reference image
  instead of judging by eye.

### From the build log

| | |
|---|---|
| ![Grade](docs/images/grade-before-after-wide.jpg) | ![God rays](docs/images/godrays-before-after.jpg) |
| **Grade.** A global warm print turned everything sepia; warmth now lives only in the light, shadows go cool. | **God rays.** The storm breaks on the music climax; rays need bright sky next to the sun. |
| ![Clouds](docs/images/clouds-before-after.jpg) | ![Metal](docs/images/metal-glare-fix.jpg) |
| **Clouds.** Merged masses and multiple scattering instead of separate clippings. | **Metal.** A soft-knee glint cap and grazing-angle damping: sheen without glare. |

![Flock shot](docs/images/flock-before-after.jpg)
**Flock.** A long lens on the line from the tower through the flock: the tower is always behind the birds, and the low
sun lights both.

![Motion blur fix](docs/images/motion-blur-fix.jpg)
**Motion blur.** Visible only in motion: the background gathered foreground pixels — a ghost edge and a red band leaking
into the sky. A depth-aware gather fixes it.

### From the Last Harbor build log

![Reference match](docs/images/last-harbor-reference-match.jpg)
**Matching the reference.** The first 4K render had the station inside the clouds and a violet palette. Six rounds,
each measured zone by zone against the reference, moved the cloud deck under the station, gathered the jets' blue light
round the columns, turned the palette teal and added the station's detail.

![Grade](docs/images/last-harbor-grade-before-after.jpg)
**Grade.** Percentiles showed lifted blacks (the darkest 1 % at 18/255 against 7 in the reference) and muted colour: a
black point instead of lift, a stronger S-curve and more colour fixed it.

![The 10 shots of Last Harbor](docs/images/last-harbor-shots.jpg)

### The AI-reference loop

Render a few key frames, ask image models to repaint them as live-action film stills *keeping the composition*, list the
differences, implement them. One such round gave this project its grade, mountains, clouds, shadows and rust.

![AI reference loop](docs/images/ai-loop-chase.jpg)

---

## Run the examples

```bash
cd example/last-autumn-on-earth      # or example/last-harbor
npm install
npm run build        # bundles src/ into dist/index.html
npx serve dist       # any static server; open http://localhost:3000
```
See [`example/last-autumn-on-earth/README.md`](example/last-autumn-on-earth/README.md) and
[`example/last-harbor/README.md`](example/last-harbor/README.md) for the shot lists, code maps, the headless test tools,
URL debug parameters and the offline render.

---

## Credits

Made by **[Michael Heina](https://michaelheina.com)** ([JemAds](https://jemads.ai)) with Claude Fable 5.2 and
Claude Opus 5.5. Real-time three.js. *Last Autumn on Earth*: music by ElevenLabs, sound from Pixabay.
*Last Harbor*: music and sound by ElevenLabs.

Techniques adapted with credit in the code from: gokayfem/glsl-studies (MIT) — afterburner, dust devil, rock strata;
the "Galata Tower" three.js scene by nolarth — sun-elevation light model and soot wash; ez-tree by Daniel Greenheck (MIT)
— tree generator, leaf and dirt textures; Poly Haven (CC0) — bark texture.

## License

[MIT](LICENSE) — use it, change it, ship it; keep the copyright notice.
Third-party sound effects from Pixabay are **not** included in this repository (see the example README).
