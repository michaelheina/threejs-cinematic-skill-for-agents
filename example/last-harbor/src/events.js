// Things that happen at given trailer times: the thrust of the jets and the lightning inside the cloud sea.
import { W } from './core.js';
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// x thrust (brightness), y length scale, z flare
export function jetsAt(T, trailer, out) {
  let thrust = 1, len = 1, flare = 0;
  if (trailer) {
    flare = sm(31.9, 32.3, T) * (1 - sm(36.3, 39.5, T));         // the climax: the jets roar up
    thrust = 1 + 0.5 * flare;
    len = 1 + 0.25 * flare;
  }
  out.set(thrust, len, flare, 0);
  return out;
}

// [time, x, y, z, strength] - lightning deep in the cloud sea, flickering in 2-3 pulses
export const FLASHES = [
  [3.6, -5200, -160, -9000, 1.2], [13.0, 6200, -200, -9000, 1.0], [18.2, -2400, -260, -4800, 1.4], [22.4, 6800, -220, -12000, 1.1],
  [29.4, 900, -120, -1400, 1.6], [30.9, -600, -140, -1100, 2.2], [34.6, 3800, -200, -6400, 1.8], [38.1, -4800, -180, -8000, 1.3], [43.2, -2600, -240, -5200, 1.2],
];
export function flashAt(T, trailer, time) {
  const t = trailer ? T : time % 48;
  for (const f of FLASHES) {
    const d = t - f[0];
    if (d < 0 || d > 0.9) continue;
    const p = Math.exp(-((d - 0.03) ** 2) / 0.0012) + 0.7 * Math.exp(-((d - 0.19) ** 2) / 0.0015) + 0.45 * Math.exp(-((d - 0.42) ** 2) / 0.004);
    return [f[1], f[2], f[3], p * f[4] * 22];
  }
  return [0, 0, 0, 0];
}
