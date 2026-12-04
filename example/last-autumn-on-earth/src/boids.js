// Flocking simulation (Reynolds boids): separation, alignment, cohesion + a roaming goal that leads each
// flock on wide passes around the tower. Pure JS so it can be tested outside the browser.

export class Flock {
  constructor(n, cfg, rng) {
    this.n = n; this.cfg = cfg;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3);
    this.up = new Float32Array(n * 3); this.acc = new Float32Array(n * 3);
    this.phase = new Float32Array(n); this.amp = new Float32Array(n); this.rate = new Float32Array(n);
    this.glide = new Float32Array(n); this.size = new Float32Array(n); this.seed = new Float32Array(n);
    const g = cfg.path(cfg.t0), g2 = cfg.path(cfg.t0 + 0.5);
    const tx = g2[0] - g[0], ty = g2[1] - g[1], tz = g2[2] - g[2], tl = Math.hypot(tx, ty, tz) || 1;
    for (let i = 0; i < n; i++) {
      const r = cfg.spread * Math.cbrt(rng()), a = rng() * 6.283, b = Math.acos(2 * rng() - 1);
      this.p[i * 3] = g[0] + r * Math.sin(b) * Math.cos(a); this.p[i * 3 + 1] = g[1] + r * Math.cos(b) * 0.4; this.p[i * 3 + 2] = g[2] + r * Math.sin(b) * Math.sin(a);
      this.v[i * 3] = tx / tl * cfg.cruise + (rng() - 0.5) * 2; this.v[i * 3 + 1] = (rng() - 0.5); this.v[i * 3 + 2] = tz / tl * cfg.cruise + (rng() - 0.5) * 2;
      this.up[i * 3 + 1] = 1;
      this.phase[i] = rng() * 6.283; this.amp[i] = 1; this.rate[i] = cfg.flap * (0.88 + rng() * 0.24);
      this.size[i] = cfg.size * (0.86 + rng() * 0.3); this.seed[i] = rng() * 100;
    }
  }

  step(dt, t, env) {
    const { n, p, v, cfg } = this, acc = this.acc;
    const Rn = cfg.near, Rn2 = Rn * Rn, Rs = cfg.sep, goal = cfg.path(t);
    // the goal steers the flock as a whole (from its centre), so birds are not all squeezed onto one point
    let mx = 0, my = 0, mz = 0;
    for (let i = 0; i < n; i++) { mx += p[i * 3]; my += p[i * 3 + 1]; mz += p[i * 3 + 2]; }
    mx /= n; my /= n; mz /= n;
    let Gx = goal[0] - mx, Gy = goal[1] - my, Gz = goal[2] - mz; const Gd = Math.hypot(Gx, Gy, Gz) + 1e-3, Gk = cfg.wGoal * Math.min(Gd / 28, 1.6) / Gd;
    Gx *= Gk; Gy *= Gk * 0.8; Gz *= Gk;
    for (let i = 0; i < n; i++) {
      const ix = i * 3, px = p[ix], py = p[ix + 1], pz = p[ix + 2], vx = v[ix], vy = v[ix + 1], vz = v[ix + 2];
      let cx = 0, cy = 0, cz = 0, ax = 0, ay = 0, az = 0, sx = 0, sy = 0, sz = 0, cnt = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const jx = j * 3, dx = p[jx] - px, dy = p[jx + 1] - py, dz = p[jx + 2] - pz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > Rn2) continue;
        // birds mostly react to what is ahead and beside them, not directly behind
        if (dx * vx + dy * vy + dz * vz < -0.45 * Math.sqrt(d2 * (vx * vx + vy * vy + vz * vz))) continue;
        cx += dx; cy += dy; cz += dz; ax += v[jx]; ay += v[jx + 1]; az += v[jx + 2]; cnt++;
        const d = Math.sqrt(d2);
        if (d < Rs) { const k = (Rs - d) / (Rs * (d + 0.05)); sx -= dx * k; sy -= dy * k; sz -= dz * k; }
      }
      let fx = 0, fy = 0, fz = 0;
      if (cnt > 0) {
        fx += cx / cnt * cfg.wCoh + (ax / cnt - vx) * cfg.wAli; fy += cy / cnt * cfg.wCoh * 3.0 + (ay / cnt - vy) * cfg.wAli; fz += cz / cnt * cfg.wCoh + (az / cnt - vz) * cfg.wAli;
      }
      fx += sx * cfg.wSep; fy += sy * cfg.wSep; fz += sz * cfg.wSep;
      // follow the roaming goal
      fx += Gx; fy += Gy; fz += Gz;
      // stragglers are pulled back toward the flock centre
      const ox = mx - px, oy = my - py, oz = mz - pz, od = Math.hypot(ox, oy * 2.5, oz);
      if (od > cfg.radius) { const k = (od - cfg.radius) * 0.22 / od; fx += ox * k; fy += oy * k * 2.5; fz += oz * k; }
      // prefer level flight, individual wander
      fy -= vy * 0.9;
      const s = this.seed[i];
      fx += Math.sin(t * 0.71 + s * 12.9) * cfg.wander; fy += Math.sin(t * 0.93 + s * 7.1) * cfg.wander * 0.35; fz += Math.cos(t * 0.63 + s * 4.7) * cfg.wander;
      // hold cruise speed (a little faster in a dive, slower in a climb)
      const sp = Math.hypot(vx, vy, vz) + 1e-3, want = cfg.cruise - vy * 0.5, k2 = (want - sp) * 0.9 / sp;
      fx += vx * k2; fy += vy * k2; fz += vz * k2;
      const fl = Math.hypot(fx, fy, fz);
      if (fl > cfg.maxAcc) { const k = cfg.maxAcc / fl; fx *= k; fy *= k; fz *= k; }
      // obstacle avoidance is applied on top of the steering limit: tower and boosters, the camera, the ground
      const tdx = px - env.tower.x, tdz = pz - env.tower.z, td = Math.hypot(tdx, tdz) + 1e-3, safe = (py - env.tower.y) < 60 ? 46 : 22;
      if (td < safe) { const k = (safe - td) / safe * 40 / td; fx += tdx * k; fz += tdz * k; }
      const cdx = px - env.cam.x, cdy = py - env.cam.y, cdz = pz - env.cam.z, cd = Math.hypot(cdx, cdy, cdz) + 1e-3;
      if (cd < 34) { const k = (34 - cd) / 34 * 26 / cd; fx += cdx * k; fy += cdy * k + 4; fz += cdz * k; }
      const hg = py - env.heightAt(px, pz);
      if (hg < 11) fy += (11 - hg) * 2.6;
      acc[ix] = fx; acc[ix + 1] = fy; acc[ix + 2] = fz;
    }
    const e = 1 - Math.exp(-dt * 3.2);
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      let vx = v[ix] + acc[ix] * dt, vy = v[ix + 1] + acc[ix + 1] * dt, vz = v[ix + 2] + acc[ix + 2] * dt;
      const sp = Math.hypot(vx, vy, vz), lim = Math.min(cfg.vmax, Math.max(cfg.vmin, sp)) / (sp + 1e-6);
      vx *= lim; vy *= lim; vz *= lim;
      if (Math.abs(vy) > 0.42 * cfg.vmax) vy = Math.sign(vy) * 0.42 * cfg.vmax;
      v[ix] = vx; v[ix + 1] = vy; v[ix + 2] = vz;
      p[ix] += vx * dt; p[ix + 1] += vy * dt; p[ix + 2] += vz * dt;
      // bank into turns: "up" leans toward the lateral acceleration
      const s2 = Math.hypot(vx, vy, vz) + 1e-6, fwx = vx / s2, fwy = vy / s2, fwz = vz / s2;
      const al = acc[ix] * fwx + acc[ix + 1] * fwy + acc[ix + 2] * fwz;
      let ux = (acc[ix] - al * fwx) * 1.25, uy = 9.8, uz = (acc[ix + 2] - al * fwz) * 1.25;
      const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
      this.up[ix] += (ux - this.up[ix]) * e; this.up[ix + 1] += (uy - this.up[ix + 1]) * e; this.up[ix + 2] += (uz - this.up[ix + 2]) * e;
      // wing beat: steady flapping with short glides, mostly on the way down
      this.glide[i] -= dt;
      if (this.glide[i] < -1 && Math.sin(t * 0.37 + this.seed[i] * 3.1) > 0.86 - (vy < -0.8 ? 0.5 : 0)) this.glide[i] = 0.5 + (this.seed[i] % 1) * 1.1;
      const target = this.glide[i] > 0 ? 0.08 : 1;
      this.amp[i] += (target - this.amp[i]) * (1 - Math.exp(-dt * 6));
      this.phase[i] += dt * 6.283 * this.rate[i] * (1 + Math.max(0, vy) * 0.06);
    }
  }
}

// three flocks: one wheeling round the tower, one working the slope left of it, one far out over the valley
export function makeFlocks(rng, env, t0) {
  const T = env.tower;
  const cfgs = [
    { n: 64, size: 1.6, cruise: 11.5, vmin: 8.5, vmax: 15, flap: 3.7, spread: 22, radius: 28, near: 21, sep: 8.2, wCoh: 0.10, wAli: 0.95, wSep: 9, wGoal: 5.0, wander: 2.6, maxAcc: 11, t0,
      path: (t) => { const a = 0.17 * t + 2.92; return [T.x + (62 + 12 * Math.sin(0.11 * t + 1)) * Math.sin(a), T.y + 30 + 12 * Math.sin(0.21 * t), T.z + (54 + 10 * Math.sin(0.13 * t)) * Math.cos(a)]; } },
    { n: 44, size: 1.55, cruise: 10.5, vmin: 8, vmax: 14, flap: 3.9, spread: 18, radius: 24, near: 20, sep: 7.8, wCoh: 0.10, wAli: 0.95, wSep: 9, wGoal: 4.8, wander: 2.6, maxAcc: 11, t0,
      path: (t) => { const a = -0.15 * t + 2; return [-68 + 48 * Math.sin(a), 23 + 11 * Math.sin(0.19 * t + 3), -118 + 36 * Math.cos(a) + 12 * Math.sin(0.07 * t)]; } },
    { n: 30, size: 1.8, cruise: 11, vmin: 8.5, vmax: 14, flap: 3.4, spread: 22, radius: 28, near: 25, sep: 9.5, wCoh: 0.08, wAli: 0.9, wSep: 8, wGoal: 4.2, wander: 2.4, maxAcc: 9, t0,
      path: (t) => { const a = 0.075 * t + 4; return [-150 + 110 * Math.sin(a), 52 + 18 * Math.sin(0.09 * t + 1), -300 + 60 * Math.cos(a)]; } },
  ];
  const flocks = cfgs.map((c) => new Flock(c.n, c, rng));
  // let the flocks settle into shape before the first frame
  const warm = 24, h = 0.05;
  for (let s = 0; s < warm / h; s++) { const t = t0 - warm + s * h; for (const f of flocks) f.step(h, t, env); }
  return flocks;
}
