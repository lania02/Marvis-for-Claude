// TypeScript port of tools/sim/couzin.py (single flock). Same model, same parameters, deterministic RNG.
// Units: body lengths and model seconds; the wallpaper maps them to metres and display time (P1 report).
import { mulberry32, gauss, Rng } from '../core/rng';

export interface FlockParams {
  n: number; s: number; tau: number; theta: number; sigma: number; alpha: number;
  r_r: number; dr_a: number; kappa: number; r_th: number; k_v: number; h_band: number;
}
export const DEFAULT_PARAMS: FlockParams = {
  n: 20, s: 3, tau: 0.1, theta: (40 * Math.PI) / 180, sigma: 0.02, alpha: (270 * Math.PI) / 180,
  r_r: 1, dr_a: 14, kappa: 0.25, r_th: 18, k_v: 0.4, h_band: 6,
};

export class Flock {
  readonly p: Float64Array; readonly v: Float64Array;
  private rng: Rng; private nv: Float64Array;
  c = 1;

  constructor(public P: FlockParams = DEFAULT_PARAMS, seed = 1) {
    this.rng = mulberry32(seed);
    const n = P.n; this.p = new Float64Array(n * 3); this.v = new Float64Array(n * 3); this.nv = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = this.rng() * Math.PI * 2, r = 2 + 4 * this.rng();
      this.p[i * 3] = r * Math.cos(a); this.p[i * 3 + 1] = -2 + 4 * this.rng(); this.p[i * 3 + 2] = r * Math.sin(a);
      let vx = -Math.sin(a) + 0.2 * gauss(this.rng), vy = 0.2 * gauss(this.rng), vz = Math.cos(a) + 0.2 * gauss(this.rng);
      const l = Math.hypot(vx, vy, vz); this.v[i * 3] = vx / l; this.v[i * 3 + 1] = vy / l; this.v[i * 3 + 2] = vz / l;
    }
  }

  step(c = this.c) {
    this.c = c;
    const P = this.P, n = P.n, p = this.p, v = this.v, out = this.nv;
    const r_o = P.r_r + c, r_a = r_o + P.dr_a, cosHalf = Math.cos(P.alpha / 2), maxTurn = P.theta * P.tau;
    for (let i = 0; i < n; i++) {
      const ix = i * 3, vx = v[ix], vy = v[ix + 1], vz = v[ix + 2];
      let rx = 0, ry = 0, rz = 0, ox = vx, oy = vy, oz = vz, ax = 0, ay = 0, az = 0, nr = 0, no = 0, na = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const jx = j * 3, dx = p[jx] - p[ix], dy = p[jx + 1] - p[ix + 1], dz = p[jx + 2] - p[ix + 2];
        const d = Math.hypot(dx, dy, dz); if (d < 1e-12) continue;
        const ux = dx / d, uy = dy / d, uz = dz / d;
        if (vx * ux + vy * uy + vz * uz <= cosHalf) continue;         // blind zone behind
        if (d < P.r_r) { rx -= ux; ry -= uy; rz -= uz; nr++; }
        else if (d < r_o) { ox += v[jx]; oy += v[jx + 1]; oz += v[jx + 2]; no++; }
        else if (d < r_a) { ax += ux; ay += uy; az += uz; na++; }
      }
      let sx: number, sy: number, sz: number;
      const unit = (x: number, y: number, z: number): [number, number, number] => { const l = Math.hypot(x, y, z) || 1e-12; return [x / l, y / l, z / l]; };
      if (nr > 0) [sx, sy, sz] = unit(rx, ry, rz);
      else if (no > 0 && na > 0) { const o = unit(ox, oy, oz), a = unit(ax, ay, az); [sx, sy, sz] = [0.5 * (o[0] + a[0]), 0.5 * (o[1] + a[1]), 0.5 * (o[2] + a[2])]; }
      else if (no > 0) [sx, sy, sz] = unit(ox, oy, oz);
      else if (na > 0) [sx, sy, sz] = unit(ax, ay, az);
      else [sx, sy, sz] = [vx, vy, vz];
      // thermal column + altitude band
      const px = p[ix], py = p[ix + 1], pz = p[ix + 2], rho = Math.hypot(px, pz);
      const taper = Math.max(0, Math.min(1, 1 - (rho / P.r_th) ** 2));
      if (rho > 1e-9) { sx += (-P.kappa * taper * px) / rho; sz += (-P.kappa * taper * pz) / rho; }
      sy += -P.k_v * Math.max(-1.5, Math.min(1.5, py / P.h_band));
      const [dx, dy, dz] = unit(sx, sy, sz);
      const dot = Math.max(-1, Math.min(1, vx * dx + vy * dy + vz * dz)), ang = Math.acos(dot);
      let [wx, wy, wz] = unit(dx - dot * vx, dy - dot * vy, dz - dot * vz);
      const phi = Math.min(ang, maxTurn);
      let nx = Math.cos(phi) * vx + Math.sin(phi) * wx, ny = Math.cos(phi) * vy + Math.sin(phi) * wy, nz = Math.cos(phi) * vz + Math.sin(phi) * wz;
      // angular noise orthogonal to the new heading
      let ex = gauss(this.rng) * P.sigma, ey = gauss(this.rng) * P.sigma, ez = gauss(this.rng) * P.sigma;
      const ed = ex * nx + ey * ny + ez * nz; ex -= ed * nx; ey -= ed * ny; ez -= ed * nz;
      [nx, ny, nz] = unit(nx + ex, ny + ey, nz + ez);
      out[ix] = nx; out[ix + 1] = ny; out[ix + 2] = nz;
      void wx; void wy; void wz;
    }
    for (let k = 0; k < n * 3; k++) { v[k] = out[k]; p[k] += P.s * P.tau * v[k]; }
  }

  /** Order parameters: polarisation, rotation about the thermal axis, centroid distance from the axis. */
  order() {
    const n = this.P.n, p = this.p, v = this.v;
    let mx = 0, my = 0, mz = 0, rot = 0, cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      const ix = i * 3; mx += v[ix]; my += v[ix + 1]; mz += v[ix + 2]; cx += p[ix]; cz += p[ix + 2];
      const rho = Math.hypot(p[ix], p[ix + 2]) || 1e-9;
      rot += (p[ix + 2] * v[ix] - p[ix] * v[ix + 2]) / rho;       // (rhô × v)·ŷ
    }
    return { op: Math.hypot(mx, my, mz) / n, axisRot: Math.abs(rot / n), escape: Math.hypot(cx / n, cz / n) };
  }
}
