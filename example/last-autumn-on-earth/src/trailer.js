// The one-minute trailer: a list of shots cut to the bars of the score (4 s each at 60 BPM).
import { LOOP } from './music.js';
import { bikeAt } from './hoverbike.js';
export const LENGTH = LOOP;   // 64 s of shots, then the end card

const lerp = (a, b, u) => a + (b - a) * u;
const mix3 = (a, b, u) => [lerp(a[0], b[0], u), lerp(a[1], b[1], u), lerp(a[2], b[2], u)];
const ease = (u) => u * u * (3 - 2 * u);
const TW = { x: 30, z: -150 };                      // tower axis

// Every shot: t0/dur in seconds, fov (vertical, degrees; a pair animates it), dof = [blur px per 1/m, focus m, max px],
// cam(u, ctx) -> { pos, look, roll }. Heights marked `agl` are above the ground under the camera.
const agl = (c, x, z, h) => c.heightAt(x, z) + h;
// camera on a circle around the tower: angle a (degrees, 0 = straight in front of it, towards +Z), radius r, height above ground h
const orbit = (c, a, r, h) => { const x = TW.x + r * Math.sin(a * Math.PI / 180), z = TW.z + r * Math.cos(a * Math.PI / 180); return [x, agl(c, x, z, h), z]; };
const pathX = (z) => { const p = -z; return 2.6 + 4.2 * Math.sin(p * 0.043 + 0.6) + 2.0 * Math.sin(p * 0.11 + 2.0) + p * 0.115; };
const tmp = [0, 0, 0], tmpB = {};
// rack focus: focus distance pulled from f0 to f1 (m) between u0 and u1, moving evenly in dioptres like a focus puller's hand
const rack = (u, u0, u1, f0, f1) => { const k = ease(Math.min(1, Math.max(0, (u - u0) / (u1 - u0)))); return 1 / lerp(1 / f0, 1 / f1, k); };

// Cut to track 2, picture time. The music: a quiet pulse every 4 s (4-20), the first drop at 20, a second hit at 28,
// the climax bursting at 34 and peaking at 35.5-36, re-hits at 44 and 52, a last hit at 60, fade-out 61-63.
export const SHOTS = [
  // 1. the opening (0-8): super-wide, long lens, the plain and the storm over the mountains - and far off a speck
  //    of a rider on a hoverbike crossing it, a long plume of dust behind
  { name: 'wide', dur: 8, fov: 26, punch: 1.3, vol: 0.6, tint: [0.96, 0.99, 1.05], dof: [30, 700, 6],
    // looks NW past the bike at the great peak (~10 km, hazed like the tower view); tower on the right edge
    cam: (u, c) => { const a = 2.30, fx = Math.cos(a), fz = -Math.sin(a), bx = -120, bz = 1060, d = 640;
      const x = bx - fx * d + 18 * u, z = bz - fz * d - 10 * u, y = c.heightAt(x, z) + 46 + 4 * u;
      const s = lerp(-55, 70, ease(u)), lx = bx + fx * 400 - fz * s, lz = bz + fz * 400 + fx * s;
      return { pos: [x, y, z], look: [lx, c.heightAt(bx, bz) + 42, lz], dof: [30, d, 6] }; } },
  // 2. first pulse (8): low behind the bike, thrusters burning, dust exploding off the ground, the tower far ahead
  { name: 'chase', dur: 4, punch: 1.0, tint: [1.0, 0.985, 0.96], vol: 0, fov: 24, dof: [30, 12, 11], mb: 4.2, hand: 1.0,
    cam: (u, c) => { const b = bikeAt(8 + 4 * u, c.heightAt, tmpB), sx = -b.dz, sz = b.dx, back = lerp(12.5, 10.5, u), off = lerp(2.6, 1.8, u);
      const x = b.x - b.dx * back + sx * off, z = b.z - b.dz * back + sz * off;
      const fr = Math.hypot(b.x - x, b.z - z), ft = Math.hypot(TW.x - x, TW.z - z);   // the focus puller lets the rider go soft and finds the tower before the cut
      return { pos: [x, b.ground + 1.45 + 0.04 * Math.sin(u * 40), z], look: [b.x + b.dx * 60, b.ground + 2.2, b.z + b.dz * 60], dof: [30, rack(u, 0.66, 0.97, fr, ft), 11] }; } },
  // 3. the pulse starts (8): quick crane up over the trees
  { name: 'crane-up', dur: 4, fov: 35.6, dof: [30, 150, 11],
    cam: (u, c) => { const x = lerp(2, -1, u), z = lerp(-4, 4, u); return { pos: [x, agl(c, x, z, lerp(2.5, 24, u)), z], look: [22, lerp(17, 30, u), -150] }; } },
  // 4. long lens climbing the trunk as the intro swells (16)
  { name: 'trunk', dur: 4, fov: 15, dof: [30, 190, 9],
    cam: (u, c) => ({ pos: [lerp(-6, -2, u), c.groundY + 2.6, 0], look: [30, lerp(54, 92, u), -150] }) },
  // 5. the first drop (20): a fast swing round the tower, close to the boosters
  { name: 'orbit-fast', dur: 4, mb: 1.5, fov: 34, dof: [30, 95, 11],
    cam: (u, c) => ({ pos: orbit(c, lerp(-70, 5, u), 92, lerp(16, 24, u)), look: [30, lerp(46, 58, u), -150] }) },
  // 6. low and fast past the trunks of the near trees (24)
  { name: 'track', dur: 4, fov: 30, dof: [120, 140, 24], hand: 0.45,   // v3.8: the near crowns fall well out of focus (they read as polygons when sharp)
    cam: (u, c) => { const x = lerp(37, 15, u), z = lerp(-7, -11, u); return { pos: [x, agl(c, x, z, 1.7), z], look: [lerp(34, 27, u), 27, -150] }; } },
  // 7. second hit (28): sideways past the globe, the saucer sliding behind it - the breath before the climax
  { name: 'globe', dur: 6, fov: 28, dof: [70, 42, 12],
    cam: (u, c) => { const x = lerp(-50, -40.5, u), z = lerp(-81, -74.5, u); return { pos: [x, agl(c, x, z, lerp(3.3, 3.8, u)), z], look: [-24, c.heightAt(-27, -106) + 9, -110], dof: [70, rack(u, 0.55, 0.92, 42, 135), 12] }; } },
  // 8. CLIMAX (34): spiral up round the tower to the nose, fastest at the start so it rides the burst
  { name: 'spiral', dur: 6, fov: 36, dof: [30, 120, 11], storm: false, oldClouds: true, shaft: [1.6, 2.8], shth: 0.8, vol: 1.3,   // v3.8: the climax breaks the storm - white sunlit cumulus, god rays
    cam: (u, c) => { const e = u * (1.45 - 0.45 * u); return { pos: orbit(c, lerp(20, 140, e), lerp(118, 84, e), lerp(14, 150, e)), look: [30, lerp(60, 250, e), -150] }; } },
  // 9. the climax settles (40): long lens on the flock with the tower behind it. The camera stands outside the flock,
  // on the line from the tower through the flock centre, so the tower is always behind the birds; the flock is on the
  // sunlit side of the tower then, so the birds and the tower are both lit by the low sun. The storm has broken.
  { name: 'flock', dur: 4, fov: 13, tint: [1.0, 1.0, 1.0], storm: false, dynSky: true,
    cam: (u, c) => {
      const f = c.flock(0, tmp), dx = f[0] - c.tower.x, dz = f[2] - c.tower.z, l = Math.hypot(dx, dz) || 1, a = lerp(0.30, 0.46, u), D = 85;
      const nx = (dx * Math.cos(a) - dz * Math.sin(a)) / l, nz = (dx * Math.sin(a) + dz * Math.cos(a)) / l, x = f[0] + nx * D, z = f[2] + nz * D;
      return { pos: [x, Math.max(f[1] - 14, c.heightAt(x, z) + 6), z], look: [f[0], f[1] + 3, f[2]], dof: [30, D, 7] };
    } },
  // 10. re-hit (44): rising arc on the right, up over the trees
  { name: 'orbit-right', dur: 8, fov: 37, dof: [30, 150, 11],
    cam: (u, c) => ({ pos: orbit(c, lerp(18, 45, u), lerp(152, 140, u), lerp(6, 31, ease(u))), look: [30, lerp(34, 48, u), -150] }) },
  // 11. last big hit (52): crane down onto the path until the tower looms overhead
  { name: 'crane-down', dur: 4, fov: 28, dof: [30, 130, 11], hand: 0.3,
    cam: (u, c) => { const e = ease(u), z = lerp(-30, -44, u), x = lerp(9, pathX(-44), u); return { pos: [x, agl(c, x, z, lerp(24, 2.3, e)), z], look: [30, lerp(42, 72, e), -150] }; } },
  // 12. the reference view (56), pulling slowly back through the last hit and the fade
  { name: 'home', dur: 8, fov: [35.6, 30.0], tint: [1.04, 1.0, 0.93], dof: [48, 140, 18], hand: 0.15,
    cam: (u, c) => { const x = lerp(2, -0.6, u), z = lerp(-9, 13, u); return { pos: [x, agl(c, x, z, lerp(2.2, 3.3, u)), z], look: [3.5, c.groundY + 19, -110], dof: [48, rack(u, 0.10, 0.42, 21, 140), 18] }; } },
];
if (SHOTS.reduce((a, s) => a + s.dur, 0) !== 64) throw new Error('shot durations must add up to 64 s');
{ let t = 0; for (const s of SHOTS) { s.t0 = t; t += s.dur; } }

// Speed ramp: as the climax settles onto the flock (40 s), the world - birds, leaves, grass, clouds - drops to a third of
// its speed for about three seconds and eases back; the camera keeps moving at full speed. Set SLOWMO = false to remove.
export const SLOWMO = true;
export function worldRate(T) {
  if (!SLOWMO) return 1;
  const sm = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
  return 1 - 0.66 * sm(39.9, 40.35, T) * (1 - sm(42.6, 43.7, T));
}
export function shotIndexAt(T) { for (let i = SHOTS.length - 1; i >= 0; i--) if (T >= SHOTS[i].t0) return i; return 0; }
export function shotCamera(s, u, ctx, out) {
  const c = s.cam(u, ctx);
  const floor = ctx.heightAt(c.pos[0], c.pos[2]) + 1.1;
  out.pos[0] = c.pos[0]; out.pos[1] = Math.max(c.pos[1], floor); out.pos[2] = c.pos[2];
  out.look[0] = c.look[0]; out.look[1] = c.look[1]; out.look[2] = c.look[2];
  out.fov = Array.isArray(s.fov) ? lerp(s.fov[0], s.fov[1], u) : s.fov;
  out.roll = c.roll || 0;
  if (s.hand) {   // operator's hand: a few slow, unrelated sways plus a little faster tremor, deterministic in trailer time
    const t = s.t0 + u * s.dur, k = s.hand, n = (a, b, c2) => Math.sin(t * a + b) * 0.6 + Math.sin(t * a * 2.13 + c2) * 0.3 + Math.sin(t * a * 5.7 + b * 1.7) * 0.1;
    out.pos[0] += 0.05 * k * n(1.1, 0.3, 2.1); out.pos[1] += 0.035 * k * n(1.37, 1.9, 0.4); out.pos[2] += 0.04 * k * n(0.93, 4.1, 3.3);
    const dl = Math.hypot(out.look[0] - out.pos[0], out.look[1] - out.pos[1], out.look[2] - out.pos[2]) * 0.0042 * k;
    out.look[0] += dl * n(0.71, 2.6, 5.1); out.look[1] += dl * n(0.83, 0.7, 1.2); out.look[2] += dl * n(0.67, 3.3, 4.4);
    out.roll += 0.0035 * k * n(0.57, 1.1, 2.9);
  }
  const d = c.dof || s.dof; out.dof[0] = d[0]; out.dof[1] = d[1]; out.dof[2] = d[2];
  out.fov *= 1 - 0.12 / Math.max(d[1], 1.5);   // focus breathing: focusing close tightens the frame a touch, as real cine lenses do
  return out;
}
export function shotPoses(s, ctx) {
  const r = [];
  for (let i = 0; i <= 4; i++) { const o = shotCamera(s, i / 4, ctx, { pos: [0, 0, 0], look: [0, 0, 0], dof: [0, 0, 0] }); r.push({ pos: o.pos.slice(), look: o.look.slice(), fov: o.fov }); }
  return r;
}
export { lerp, mix3, ease, TW };
