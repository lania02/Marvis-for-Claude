// 汝窑开片 on the rotating drum, generated deterministically (same seed → same glaze every load).
// Large crackle (大开片): a Poisson-disk Voronoi on the cylinder (periodic in u), with every shared edge bent into a
// gently wandering crack. Crab-claw crackle (蟹爪纹): short tapered cracks that start on an existing crack and grow
// into the cell until they meet another crack (T-junction) or die out — the order real glaze fractures in.
// Coordinates: u = drum longitude (deg, = right ascension on the globe), v = drum height (deg, = declination).
// Internally U = u·ax so that cells come out round on screen at the front of the drum.
import { mulberry32, gauss, Rng } from '../core/rng';

export interface CrackleSpec { ax: number; vMin: number; vMax: number; r0: number; smallPerCell: number; seed: number }
export const CRACKLE: CrackleSpec = { ax: 1.57, vMin: -62, vMax: 52, r0: 11.2, smallPerCell: 13, seed: 1127 };

export interface Cell { u: number; v: number; nb: number[]; edges: number[] }
export interface Edge { a: number; b: number; s0: number; s1: number; merged: boolean }
export interface Crackle {
  /** 8 floats per segment: u0, v0, u1, v1, w0, w1, level (0 large, 1 small), owner (edge id / cell id). */
  seg: Float32Array; count: number; cells: Cell[]; edges: Edge[];
}

type P = [number, number];
const hash = (a: number, b: number) => (Math.imul(a + 0x9e37, 0x85ebca6b) ^ Math.imul(b + 0x7f4a, 0xc2b2ae35)) >>> 0;

/** Smooth value noise in [0,1], periodic in U with period `pu`. */
function noise2(U: number, V: number, pu: number, scale: number, seed: number) {
  const nu = Math.max(1, Math.round(pu / scale)), x = (U / pu) * nu, y = V / scale;
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const h = (i: number, j: number) => (hash(((i % nu) + nu) % nu, j + 9999 + seed) % 10007) / 10007;
  const s = (t: number) => t * t * (3 - 2 * t), a = s(fx), b = s(fy);
  return (h(xi, yi) * (1 - a) + h(xi + 1, yi) * a) * (1 - b) + (h(xi, yi + 1) * (1 - a) + h(xi + 1, yi + 1) * a) * b;
}

export function buildCrackle(spec: CrackleSpec = CRACKLE): Crackle {
  const rng = mulberry32(spec.seed), PU = 360 * spec.ax, V0 = spec.vMin, V1 = spec.vMax;
  const rAt = (U: number, V: number) => spec.r0 * (0.72 + 0.6 * noise2(U, V, PU, spec.r0 * 5, spec.seed));
  const wrapU = (U: number) => ((U % PU) + PU) % PU;
  const dU = (a: number, b: number) => { let d = b - a; d -= Math.round(d / PU) * PU; return d; };   // periodic difference

  // ---- Poisson-disk seeds (Bridson), variable radius
  const rmin = spec.r0 * 0.72, cs = rmin / Math.SQRT2, gw = Math.ceil(PU / cs), gh = Math.ceil((V1 - V0) / cs);
  const grid = new Int32Array(gw * gh).fill(-1), pts: P[] = [], active: number[] = [];
  const gi = (U: number, V: number) => Math.min(gh - 1, Math.floor((V - V0) / cs)) * gw + (Math.floor(U / cs) % gw);
  const near = (U: number, V: number, R: number, f: (k: number) => void) => {
    const n = Math.ceil(R / cs), cx = Math.floor(U / cs), cy = Math.floor((V - V0) / cs);
    for (let y = Math.max(0, cy - n); y <= Math.min(gh - 1, cy + n); y++) for (let x = cx - n; x <= cx + n; x++) {
      const k = grid[y * gw + (((x % gw) + gw) % gw)]; if (k >= 0) f(k);
    }
  };
  const add = (p: P) => { pts.push(p); active.push(pts.length - 1); grid[gi(p[0], p[1])] = pts.length - 1; };
  add([rng() * PU, V0 + rng() * (V1 - V0)]);
  while (active.length) {
    const ai = Math.floor(rng() * active.length), p = pts[active[ai]], r = rAt(p[0], p[1]);
    let placed = false;
    for (let t = 0; t < 30 && !placed; t++) {
      const a = rng() * Math.PI * 2, d = r * (1 + rng());
      const q: P = [wrapU(p[0] + Math.cos(a) * d), p[1] + Math.sin(a) * d];
      if (q[1] < V0 || q[1] > V1) continue;
      const rq = rAt(q[0], q[1]); let ok = true;
      near(q[0], q[1], spec.r0 * 1.4, k => { if (ok && Math.hypot(dU(q[0], pts[k][0]), q[1] - pts[k][1]) < 0.5 * (rq + rAt(pts[k][0], pts[k][1]))) ok = false; });
      if (ok) { add(q); placed = true; }
    }
    if (!placed) active.splice(ai, 1);
  }

  // ---- Voronoi cells by half-plane clipping; each polygon edge is tagged with the neighbour that made it
  type Poly = { v: P[]; tag: number[] };
  const clip = (poly: Poly, s: P, o: P, tag: number): Poly => {
    const mx = (s[0] + o[0]) / 2, my = (s[1] + o[1]) / 2, nx = o[0] - s[0], ny = o[1] - s[1];
    const side = (p: P) => (p[0] - mx) * nx + (p[1] - my) * ny;          // ≤ 0: closer to s
    const out: Poly = { v: [], tag: [] }, n = poly.v.length;
    for (let k = 0; k < n; k++) {
      const A = poly.v[k], B = poly.v[(k + 1) % n], da = side(A), db = side(B), t = poly.tag[k];
      const I = (): P => { const f = da / (da - db); return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f]; };
      if (da <= 0 && db <= 0) { out.v.push(A); out.tag.push(t); }
      else if (da <= 0 && db > 0) { out.v.push(A); out.tag.push(t); out.v.push(I()); out.tag.push(tag); }
      else if (da > 0 && db <= 0) { out.v.push(I()); out.tag.push(t); }
    }
    return out;
  };
  const R = spec.r0 * 3;
  const polys: Poly[] = pts.map((s, i) => {
    let poly: Poly = { v: [[s[0] - R, Math.max(V0, s[1] - R)], [s[0] + R, Math.max(V0, s[1] - R)], [s[0] + R, Math.min(V1, s[1] + R)], [s[0] - R, Math.min(V1, s[1] + R)]], tag: [-1, -1, -1, -1] };
    const cand: number[] = []; near(s[0], s[1], R, k => { if (k !== i) cand.push(k); });
    cand.sort((a, b) => Math.hypot(dU(s[0], pts[a][0]), pts[a][1] - s[1]) - Math.hypot(dU(s[0], pts[b][0]), pts[b][1] - s[1]));
    for (const k of cand) poly = clip(poly, s, [s[0] + dU(s[0], pts[k][0]), pts[k][1]], k);
    return poly;
  });

  // ---- edges: unique per neighbour pair, bent by midpoint displacement; stored in the lower-id cell's frame
  const segs: number[] = [], cells: Cell[] = pts.map(p => ({ u: p[0] / spec.ax, v: p[1], nb: [], edges: [] })), edges: Edge[] = [];
  const edgeKey = new Map<number, number>(), bent = new Map<number, P[]>();
  // segments are split to ≤ 1.2° of drum longitude/height, so each projects onto the cylinder as a straight piece
  const pushSeg = (a: P, b: P, w0: number, w1: number, level: number, owner: number) => {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]) / spec.ax, Math.abs(b[1] - a[1])) / 1.2));
    for (let k = 0; k < n; k++) {
      const f0 = k / n, f1 = (k + 1) / n;
      segs.push((a[0] + (b[0] - a[0]) * f0) / spec.ax, a[1] + (b[1] - a[1]) * f0, (a[0] + (b[0] - a[0]) * f1) / spec.ax, a[1] + (b[1] - a[1]) * f1,
        w0 + (w1 - w0) * f0, w0 + (w1 - w0) * f1, level, owner);
    }
  };
  const bend = (A: P, B: P, r: Rng): P[] => {
    let line: P[] = [A, B], amp = 0.075 * Math.hypot(B[0] - A[0], B[1] - A[1]);
    for (let depth = 0; depth < 3; depth++, amp *= 0.5) {
      const nl: P[] = [line[0]];
      for (let k = 0; k < line.length - 1; k++) {
        const a = line[k], b = line[k + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, o = gauss(r) * amp;
        nl.push([(a[0] + b[0]) / 2 - (dy / l) * o, (a[1] + b[1]) / 2 + (dx / l) * o], b);
      }
      line = nl;
    }
    return line;
  };
  polys.forEach((poly, i) => {
    const n = poly.v.length;
    for (let k = 0; k < n; k++) {
      const j = poly.tag[k]; if (j < 0) continue;
      const key = Math.min(i, j) * 100000 + Math.max(i, j);
      if (!cells[i].nb.includes(j)) cells[i].nb.push(j);
      if (edgeKey.has(key)) { const e = edgeKey.get(key)!; if (!cells[i].edges.includes(e)) cells[i].edges.push(e); continue; }
      if (i > j) continue;                                                // draw from the lower id's polygon only
      const er = mulberry32(hash(i, j)), line = bend(poly.v[k], poly.v[(k + 1) % n], er);
      // about a third of the Voronoi walls never cracked: cells merge into long, irregular plates, and the
      // surviving cracks run on through their junctions. Each crack has its own depth (line weight).
      const merged = er() < 0.3, wf = 0.55 + 0.6 * er();
      const id = edges.length, s0 = segs.length / 8;
      if (!merged) for (let q = 0; q < line.length - 1; q++) pushSeg(line[q], line[q + 1], wf, wf, 0, id);
      edges.push({ a: i, b: j, s0, s1: segs.length / 8, merged }); edgeKey.set(key, id); bent.set(id, line); cells[i].edges.push(id);
    }
  });
  // edges discovered from the higher-id side after their first mention
  polys.forEach((poly, i) => poly.tag.forEach(j => { if (j < 0) return; const e = edgeKey.get(Math.min(i, j) * 100000 + Math.max(i, j)); if (e !== undefined && !cells[i].edges.includes(e)) cells[i].edges.push(e); }));

  // ---- crab-claw cracks inside each cell
  const crosses = (a: P, b: P, c: P, d: P): number => {             // parameter t along a→b of the intersection, or −1
    const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1], den = r0 * s1 - r1 * s0;
    if (Math.abs(den) < 1e-12) return -1;
    const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den, u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
    return t > 1e-6 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
  };
  cells.forEach((cell, ci) => {
    const S: P = [pts[ci][0], pts[ci][1]], r = mulberry32(hash(ci, 77));
    const wall: Array<[P, P]> = [];
    for (const e of cell.edges) {
      if (edges[e].merged) continue;
      const line = bent.get(e)!, mid = line[line.length >> 1], shift = Math.round((mid[0] - S[0]) / PU) * PU;
      for (let q = 0; q < line.length - 1; q++) wall.push([[line[q][0] - shift, line[q][1]], [line[q + 1][0] - shift, line[q + 1][1]]]);
    }
    if (!wall.length) return;
    const lens = wall.map(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1])), total = lens.reduce((x, y) => x + y, 0);
    const claws: Array<[P, P]> = [], nClaw = Math.round(spec.smallPerCell * (0.7 + 0.6 * r()));
    for (let c = 0; c < nClaw; c++) {
      let host: [P, P];
      if (claws.length > 2 && r() < 0.25) host = claws[Math.floor(r() * claws.length)];
      else { let x = r() * total, k = 0; while (x > lens[k] && k < lens.length - 1) x -= lens[k++]; host = wall[k]; }
      const f = 0.15 + 0.7 * r(), p: P = [host[0][0] + (host[1][0] - host[0][0]) * f, host[0][1] + (host[1][1] - host[0][1]) * f];
      const hx = host[1][0] - host[0][0], hy = host[1][1] - host[0][1], hl = Math.hypot(hx, hy) || 1;
      let nx = -hy / hl, ny = hx / hl;
      if (nx * (S[0] - p[0]) + ny * (S[1] - p[1]) < 0) { nx = -nx; ny = -ny; }
      let head = Math.atan2(ny, nx) + gauss(r) * 0.45, cur = p;
      const steps = 2 + Math.floor(r() * 5), step = spec.r0 * (0.07 + 0.05 * r());
      const path: P[] = [p]; let joined = false;
      for (let s = 0; s < steps && !joined; s++) {
        head += gauss(r) * 0.22;
        let nxt: P = [cur[0] + Math.cos(head) * step, cur[1] + Math.sin(head) * step], best = 2;
        for (const [a, b] of [...wall, ...claws]) { if (s === 0 && a === host[0] && b === host[1]) continue; const t = crosses(cur, nxt, a, b); if (t >= 0 && t < best) best = t; }
        if (best <= 1) { nxt = [cur[0] + (nxt[0] - cur[0]) * best, cur[1] + (nxt[1] - cur[1]) * best]; joined = true; }
        path.push(nxt); cur = nxt;
      }
      const L = path.length - 1;
      for (let q = 0; q < L; q++) {
        const w0 = 1 - 0.6 * (q / L), w1 = joined && q === L - 1 ? 0.6 : 1 - 0.6 * ((q + 1) / L);
        pushSeg(path[q], path[q + 1], w0, w1, 1, ci); claws.push([path[q], path[q + 1]]);
      }
    }
  });

  const seg = new Float32Array(segs);
  return { seg, count: seg.length / 8, cells, edges };
}
