# Build log

Each round was a separate version reviewed side by side with the previous one.

- **Base (4K render)** — the trailer as first rendered offline: post chain, atmosphere, sky buffer, terrain, flora,
  boids, hoverbike and dust, music clock, ambience, UI, offline renderer.
- **v2** — golden-hour light from transmittance, volumetric shadowed in-scattering, raymarched afterburner, dust devil,
  mountain strata, crown self-shadowing, falling leaves, heat haze, hand-held camera, dolly zoom, tower weathering,
  roadside detail, per-shot tint.
- **v3–v3.4** — film grain model, storm clouds after the chase, dust devil rebuilt in metres with flow-map rotation,
  detailed birds, rider and hoverbike redesigned from AI concept stills, motion blur on the ground.
- **v3.5** — backpack tanks removed (they poked through the cape); metallic tower hull.
- **v3.6** — metal glare and lens-ghost dots removed (soft-knee glint cap).
- **v3.7** — the AI-reference round: split-tone grade instead of global sepia, thinner far haze, snow on far peaks,
  cloud bellies grey-blue, hoverbike shadow map, rust bleeds, scrub over the plain; visible metal sheen again.
- **v3.8** — "brickwork" dashes on far peaks fixed (sine ledges), metal glint halved, god rays restored on the climax
  (storm breaks, per-shot shaft ramp), heavy defocus on near foliage.
- **v3.9** — clouds: merged masses, bigger billows, octave multiple scattering with a silver lining, ragged clear zone
  (no more flat cloud walls).
- **v3.10** — depth-aware motion blur and a smoothed shutter (no ghost edges or crawling halos in motion); no bright rim
  on metal silhouettes.
- **v3.11** — no lighting jump in the crane-up shot (the shadow map follows the bike only while the camera is with it).
- **v3.12** — a second, altocumulus cloud deck; cloud shadows follow the merged cloud masses.
- **v3.13** — "Cinematic Skill for Agents" on the end card, meta and Open Graph tags.
- **v3.14** — final: the flock shot rebuilt. The long-lens camera stands on the line from the tower through the flock
  centre, so the tower is always behind the birds; the flock passes the sunlit side of the tower then, so birds and tower
  are lit by the low sun. The shot's sky window is predicted from the flock's goal path at the shot's world time.
