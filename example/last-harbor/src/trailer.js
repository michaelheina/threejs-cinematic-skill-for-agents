// The trailer: ten shots cut to the bars of the score (60 BPM, 4 s bars), then the title.
import { W } from './core.js';
export const END_CUT = 48.3;    // the picture fades out with the last note of the score (48.3 s); the title rises out of black
export const LENGTH = 56;
const lerp = (a, b, u) => a + (b - a) * u;
const ease = (u) => u * u * (3 - 2 * u);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const Y = W.Y0;
// rack focus, moving evenly in dioptres like a focus puller's hand
const rack = (u, u0, u1, f0, f1) => { const k = ease(clamp01((u - u0) / (u1 - u0))); return 1 / lerp(1 / f0, 1 / f1, k); };
const dirLook = (pos, d, dist = 1000) => [pos[0] + d[0] * dist, pos[1] + d[1] * dist, pos[2] + d[2] * dist];
const nlerp = (a, b, u) => { const v = [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)], l = Math.hypot(...v); return v.map((x) => x / l); };
const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const PLANET = norm([-0.473, 0.423, -0.773]);

export const SHOT_NAMES = { planet: 'The planet', skim: 'Over the clouds', pass: 'The shuttle', hull: 'The hull', under: 'Underside', mast: 'The mast', impact: 'Into the clouds', orbit: 'The station', top: 'Above', hero: 'Last harbor' };

// Every shot: dur (s), fov (vertical deg; a pair animates it), dof [blur px per 1/m, focus m, max px], mb (motion blur x),
// hand (operator's hand), cam(u, ctx) -> { pos, look, roll?, dof? }
// Cut to the Ambient score: no pulse before 20 s, then a deep hit every 4.02 s (20.15, 24.23, 28.27, 32.26, 36.27, 40.26, 44.27);
// the last note ends at 48.3. Every cut changes the size of the shot (wide -> close -> medium ...), never wide -> wide.
export const SHOTS = [
  // 1. out of black: the planet with its lit cities, the camera tilts down to the cloud sea and finds the station far off (extreme wide)
  { name: 'planet', dur: 8.09, fov: [24, 20], dof: [30, 4000, 6], tint: [0.97, 1.0, 1.04], hand: 0.25,
    cam: (u) => { const pos = [lerp(-1560, -1380, u), lerp(480, 440, u), lerp(4380, 4150, u)];
      const toSt = norm([0 - pos[0], Y - 40 - pos[1], 0 - pos[2]]);
      // the tilt is already moving when the picture fades up (a linear share from frame one), then sweeps down to the station
      const w = clamp01(u / 0.92), d = nlerp(PLANET, toSt, 0.3 * w + 0.7 * ease(w));
      return { pos, look: dirLook(pos, d), dof: [30, rack(u, 0.3, 0.9, 20000, 4300), 6] }; } },
  // 2. close: long lens drifting across the face of the drum - slot windows, rust, a beacon
  { name: 'hull', dur: 4.02, fov: 9.5, dof: [30, 900, 9], hand: 0.35,
    cam: (u) => ({ pos: [lerp(380, 120, u), lerp(520, 545, u), 1050], look: [lerp(150, 40, u), lerp(522, 530, u), 250] }) },
  // 3. medium-wide from the side: the shuttle streaks past far behind the station, left to right with its sound
  { name: 'pass', dur: 4.02, fov: 22, dof: [30, 1700, 8], hand: 0.2, mist: 0.8,
    cam: (u) => ({ pos: [lerp(-1520, -1480, u), lerp(440, 432, u), lerp(920, 880, u)], look: [lerp(10, 30, u), 470, 0] }) },
  // 4. wide and low: skimming the cloud tops toward the station, the score swelling
  { name: 'skim', dur: 4.02, fov: 30, dof: [30, 2600, 9], mb: 1.5, hand: 0.3, mist: 0.75,
    cam: (u) => { const z = lerp(3500, 2600, u), x = lerp(-260, -180, u); return { pos: [x, 300 + 6 * Math.sin(u * 5), z], look: [lerp(-40, 0, u), Y - 60, 0], roll: lerp(-0.035, -0.012, u) }; } },
  // 5. the first hit (20.15): close and low under the belly, the rings overhead, tilting down the cables to the jets
  { name: 'under', dur: 4.08, fov: 34, dof: [30, 420, 11], mb: 1.2, hand: 0.4, mist: 0.35,
    cam: (u) => { const e = ease(u); return { pos: [lerp(300, 230, u), lerp(330, 300, u), lerp(360, 300, u)], look: [lerp(20, 0, e), lerp(Y - 60, 210, e), lerp(30, 0, e)] }; } },
  // 6. medium, long lens: crane up the lattice mast, beacons sliding past, the station behind
  { name: 'mast', dur: 4.04, fov: 17, dof: [34, 760, 14], hand: 0.3,
    cam: (u) => { const e = ease(u); return { pos: [lerp(-700, -680, u), lerp(Y - 190, Y + 230, e), lerp(640, 620, u)], look: [lerp(-60, -20, u), lerp(Y - 110, Y + 90, e), 0] }; } },
  // 7. medium: down at the cloud tops, where the columns bore into the cloud and light it from inside
  { name: 'impact', dur: 3.99, fov: 30, dof: [30, 760, 11], hand: 0.45, mist: 0.4,
    cam: (u) => ({ pos: [lerp(640, 560, u), lerp(380, 360, u), lerp(560, 500, u)], look: [lerp(-20, 0, u), lerp(190, 230, u), 0] }) },
  // 8. CLIMAX (32.26): the jets roar up, a sweeping arc round the whole station (wide)
  { name: 'orbit', dur: 4.01, fov: 34, dof: [30, 1150, 9], mb: 1.4, mist: 0.75,
    cam: (u) => { const e = u * (1.35 - 0.35 * u), a = lerp(-62, -10, e) * Math.PI / 180, r = lerp(1250, 1150, e);
      return { pos: [r * Math.sin(a), lerp(520, 420, e), r * Math.cos(a)], look: [0, lerp(470, 450, e), 0] }; } },
  // 9. medium, high: over the crown of the dome, looking down past it to the lit cloud sea
  { name: 'top', dur: 3.99, fov: 30, dof: [30, 1150, 10], hand: 0.2,
    cam: (u) => ({ pos: [lerp(640, 560, u), lerp(1380, 1330, u), lerp(760, 660, u)], look: [lerp(-60, -30, u), lerp(560, 540, u), 0] }) },
  // 10. the frame of the reference (40.26): a slow push through the last hits and the fade
  { name: 'hero', dur: 8.04, fov: [38, 36], dof: [30, 1050, 8], hand: 0.12, tint: [1.0, 1.0, 1.02],
    cam: (u) => ({ pos: [lerp(40, 40, u), lerp(394, 386, u), lerp(1260, 1020, u)], look: [lerp(12, 8, u), lerp(488, 462, u), 0] }) },
];
if (Math.abs(SHOTS.reduce((a, s) => a + s.dur, 0) - END_CUT) > 1e-6) throw new Error('shot durations must add up to END_CUT');
{ let t = 0; for (const s of SHOTS) { s.t0 = t; t += s.dur; } }

export function shotIndexAt(T) { for (let i = SHOTS.length - 1; i >= 0; i--) if (T >= SHOTS[i].t0) return i; return 0; }
export function shotCamera(s, u, ctx, out) {
  u = Math.min(u, 1);
  const c = s.cam(u, ctx);
  out.pos[0] = c.pos[0]; out.pos[1] = c.pos[1]; out.pos[2] = c.pos[2];
  out.look[0] = c.look[0]; out.look[1] = c.look[1]; out.look[2] = c.look[2];
  out.fov = Array.isArray(s.fov) ? lerp(s.fov[0], s.fov[1], ease(u)) : s.fov;
  out.roll = c.roll || 0;
  if (s.hand) {   // operator's hand: slow unrelated sways and a little tremor, deterministic in trailer time
    const t = s.t0 + u * s.dur, k = s.hand, n = (a, b, c2) => Math.sin(t * a + b) * 0.6 + Math.sin(t * a * 2.13 + c2) * 0.3 + Math.sin(t * a * 5.7 + b * 1.7) * 0.1;
    const dl = Math.hypot(out.look[0] - out.pos[0], out.look[1] - out.pos[1], out.look[2] - out.pos[2]) * 0.0042 * k;
    out.look[0] += dl * n(0.71, 2.6, 5.1); out.look[1] += dl * n(0.83, 0.7, 1.2); out.look[2] += dl * n(0.67, 3.3, 4.4);
    out.roll += 0.0035 * k * n(0.57, 1.1, 2.9);
  }
  const d = c.dof || s.dof; out.dof[0] = d[0]; out.dof[1] = d[1]; out.dof[2] = d[2];
  out.fov *= 1 - 0.12 / Math.max(d[1], 1.5);
  return out;
}
export { lerp, ease };
