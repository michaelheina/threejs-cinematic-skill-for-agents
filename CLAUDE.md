# Instructions for coding agents

This repository contains a skill for building cinematic real-time three.js scenes.

- When asked to build, recreate, improve or audit a cinematic three.js scene (often from a reference image), follow
  `skills/threejs-cinematic-scenes/SKILL.md` and read the files in `skills/threejs-cinematic-scenes/references/` as needed.
- `example/last-autumn-on-earth/` (daylight, terrain, vegetation, a hero tower) and `example/last-harbor/` (night,
  a cloud sea under the camera, a hero station, afterburner jets) are the reference implementations; lift modules from
  them rather than starting from three.js defaults.
- Render check frames and look at them after every change; compare before/after; never overwrite a version the user
  approved.
