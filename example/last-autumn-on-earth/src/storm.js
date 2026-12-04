// A distant storm inside the dark cloud front over the mountains: no bolt is ever seen, only the clouds lighting up
// from within for a fraction of a second, two or three flickers per strike. In the trailer the strikes are placed on
// the music (the hits at 20, 28 and the climax at 34); in free flight they come every 6-14 s at random.

// trailer strikes: [time (s), azimuth offset from the view (deg), elevation (deg), strength]
export const STRIKES = [[6.6, -24, 5, 0.8], [20.05, 18, 4, 1.0], [28.05, -14, 6, 0.9], [34.0, 26, 5, 1.3], [46.6, -30, 4, 0.75], [52.0, 12, 5, 1.0], [57.9, -18, 4, 0.8]];
// the shape of one strike: two or three flickers - a flash and an after-flash, or a faint lead-in, the flash and one more
const SHAPES = [[[0.0, 1.0], [0.18, 0.55]], [[0.0, 0.4], [0.09, 1.0], [0.31, 0.6]], [[0.0, 1.0], [0.24, 0.7]]];
const strikeShape = (dt, kind = 0) => {
  if (dt < 0 || dt > 1.6) return 0;
  let f = 0; for (const [t, a] of SHAPES[kind % SHAPES.length]) if (dt >= t) f += a * Math.exp(-(dt - t) / 0.06);
  return Math.min(1.6, f + 0.12 * Math.exp(-dt / 0.6));      // and a faint glow lingering in the cloud
};
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// free flight: the strike in 10-second slot s (or null for a quiet slot)
export function freeStrike(s) { return hash(s) < 0.25 ? null : { t: s * 10 + hash(s + 0.5) * 8, k: 0.7 + 0.5 * hash(s + 0.7) }; }

// returns [dirX, dirY, dirZ, strength] for the sky shader; yaw = the camera's heading (radians, 0 = looking down -Z)
export function flashAt(T, trailer, wt, yaw) {
  let best = null;
  if (trailer) {
    STRIKES.forEach(([t, az, el, k], i) => { const f = strikeShape(T - t, i) * k; if (f > 0.002 && (!best || f > best[0])) best = [f, az, el]; });
  } else {
    // free flight: one strike per 10 s slot, at a random moment in it, some slots stay quiet
    const slot = Math.floor(wt / 10);
    for (const s of [slot, slot - 1]) {
      const st = freeStrike(s); if (!st) continue;
      const t = st.t, f = strikeShape(wt - t, Math.floor(hash(s + 0.2) * 3)) * st.k;
      if (f > 0.002 && (!best || f > best[0])) best = [f, (hash(s + 0.3) - 0.5) * 70, 3 + hash(s + 0.9) * 5];
    }
  }
  if (!best) return [0, 1, 0, 0];
  const a = yaw + best[1] * Math.PI / 180, e = best[2] * Math.PI / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e), best[0]];
}
