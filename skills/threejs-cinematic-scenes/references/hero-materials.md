# Hero structure and materials

## Building the hero

Procedural lathe profiles + extrusions; panels, seams, windows, rosettes by shader in object space; analytic crevice
darkening; dirt under every ledge; small scale cues (cables, railings, pipes, tiny people).
- Avoid long straight vertical strips on a tapering surface and deep narrow ribs — they catch the sun as white lines.
- Give the hero a tiny bit of exposure to the sky (rim) and keep the strongest contrast on it.

## Weathering (soot-and-rain wash)

- **Drips** from the top seam of every panel: thin columns, random length 0.5–3 m, darkening ×0.5.
- **Rust runs** below panel seams: `smoothstep(0.58,0.78, noise(flow.x*1.1, row))·smoothstep(len*1.8, 0, below)` →
  `alb*(0.66,0.38,0.21)` at 0.85.
- **Rust bleeds** from seams and rivet lines, a hand-span apart, fading down the panel, faded by footprint:
  `smoothstep(.62,.80, noise(flow.x*7.5, row*2.3))·smoothstep(len*0.9, 0, below)` → `alb*(0.80,0.50,0.30)` at 0.7.
- Splashed dirt on the lowest 3 m, blown sand settled on up-facing surfaces (`normal.y` mask), rust patches as matte,
  non-metallic regions (`hRough` high).
- Scale: columns ~0.6 m wide, faded by footprint; thinner ones vanish beyond 50 m.

## Metal that reads as metal — without glare (v3.5 → v3.10)

The naive version (metalness 0.6, roughness 0.36) looks dull grey in most frames and, when the sun lines up, the
curved edges blow out into white stripes; bloom, anamorphic streaks and a **scatter of lens-ghost dots** follow, and
the sub-pixel bright rim **shimmers in motion**. What works:

```glsl
// after lights_fragment_end, in the hull material only:
float hs = max(reflectedLight.directSpecular.r, max(reflectedLight.directSpecular.g, reflectedLight.directSpecular.b));
reflectedLight.directSpecular *= 1.0/(1.0 + hs/3.2);           // soft-knee the sun glint (cap ≈ 3.2 above diffuse)
float nv = smoothstep(0.04, 0.30, abs(dot(geometryNormal, geometryViewDir)));
reflectedLight.directSpecular   *= mix(0.30, 1.0, nv);          // no white rim on the silhouette
reflectedLight.indirectSpecular *= mix(0.45, 1.0, nv);          // no bright sky mirror on the silhouette
```
- Metalness 0.55, roughness ×0.6 of the base, `envMapIntensity` 1.9 (the sky reflection is what makes the sheen visible in
  ordinary frames), metalness masked off where rust/grime raise roughness.
- Tune the cap by eye on the frames where the sun grazes the hull: 1–2 = matte paint, 3–7 = visible satin sheen,
  ≥14 = glare and streaks. Clients tend to ask for "visible but not blinding" — start at 3.2.
- Fix glare at the source; do not try to fix it by lowering bloom or streak strength globally.

## Glowing elements

Windows, rosettes: emissive with a small flicker; keep their streaks (that is where anamorphic flares belong).
Copper/gold domes: satin metal (roughness 0.58, metalness 0.9) — they flare into a white disc when they catch the sun.
