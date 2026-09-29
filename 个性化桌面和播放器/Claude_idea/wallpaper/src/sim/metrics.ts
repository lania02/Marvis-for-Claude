// Online metrics shown on the window: VAR(1) max |eigenvalue| of (O_p, O_r) with the P1-calibrated
// sampling interval, the relaxation-time estimate tau_hat = -dt / ln|lambda|, and H1 persistence of the flock.

/** OLS VAR(1) on a (T × 2) series; returns max |eigenvalue| of A in x_t = A x_{t-1} + e. */
export function var1MaxEig(xs: Array<[number, number]>): number {
  const n = xs.length; if (n < 6) return NaN;
  let m0 = 0, m1 = 0; for (const [a, b] of xs) { m0 += a; m1 += b; } m0 /= n; m1 /= n;
  // Z = x_{t-1}, Y = x_t (centred). A^T = (Z^T Z)^{-1} Z^T Y
  let s00 = 0, s01 = 0, s11 = 0, c00 = 0, c01 = 0, c10 = 0, c11 = 0;
  for (let t = 1; t < n; t++) {
    const z0 = xs[t - 1][0] - m0, z1 = xs[t - 1][1] - m1, y0 = xs[t][0] - m0, y1 = xs[t][1] - m1;
    s00 += z0 * z0; s01 += z0 * z1; s11 += z1 * z1;
    c00 += z0 * y0; c01 += z0 * y1; c10 += z1 * y0; c11 += z1 * y1;
  }
  const det = s00 * s11 - s01 * s01; if (Math.abs(det) < 1e-12) return NaN;
  const i00 = s11 / det, i01 = -s01 / det, i11 = s00 / det;
  // At = inv(S) * C  → A = At^T
  const at00 = i00 * c00 + i01 * c10, at01 = i00 * c01 + i01 * c11, at10 = i01 * c00 + i11 * c10, at11 = i01 * c01 + i11 * c11;
  const a = at00, b = at10, c = at01, d = at11;            // A = [[a b],[c d]]
  return eig2(a, b, c, d).mag;
}

/** Dominant eigenvalue of [[a b],[c d]]: magnitude and argument (0 or π for real, ±θ for a complex pair). */
export function eig2(a: number, b: number, c: number, d: number): { mag: number; arg: number } {
  const tr = a + d, dt = a * d - b * c, disc = tr * tr / 4 - dt;
  if (disc >= 0) { const r = Math.sqrt(disc), l1 = tr / 2 + r, l2 = tr / 2 - r, l = Math.abs(l1) >= Math.abs(l2) ? l1 : l2; return { mag: Math.abs(l), arg: l >= 0 ? 0 : Math.PI }; }
  return { mag: Math.sqrt(dt), arg: Math.atan2(Math.sqrt(-disc), tr / 2) };
}

/** VAR(1) dominant eigenvalue with its argument (for plotting on the unit circle). */
export function var1Eig(xs: Array<[number, number]>): { mag: number; arg: number } {
  const n = xs.length; if (n < 6) return { mag: NaN, arg: 0 };
  let m0 = 0, m1 = 0; for (const [p, q] of xs) { m0 += p; m1 += q; } m0 /= n; m1 /= n;
  let s00 = 0, s01 = 0, s11 = 0, c00 = 0, c01 = 0, c10 = 0, c11 = 0;
  for (let t = 1; t < n; t++) {
    const z0 = xs[t - 1][0] - m0, z1 = xs[t - 1][1] - m1, y0 = xs[t][0] - m0, y1 = xs[t][1] - m1;
    s00 += z0 * z0; s01 += z0 * z1; s11 += z1 * z1; c00 += z0 * y0; c01 += z0 * y1; c10 += z1 * y0; c11 += z1 * y1;
  }
  const det = s00 * s11 - s01 * s01; if (Math.abs(det) < 1e-12) return { mag: NaN, arg: 0 };
  const i00 = s11 / det, i01 = -s01 / det, i11 = s00 / det;
  return eig2(i00 * c00 + i01 * c10, i01 * c00 + i11 * c10, i00 * c01 + i01 * c11, i01 * c01 + i11 * c11);
}

export const tauHat = (lambda: number, dt: number) => (lambda > 0 && lambda < 1 ? -dt / Math.log(lambda) : Infinity);

/** H1 persistence (longest bar) of a Vietoris–Rips filtration on up to ~30 points, Z2 column reduction. */
export function h1Persistence(pts: Array<[number, number]>): { birth: number; death: number; length: number } {
  const n = pts.length, edges: Array<[number, number, number]> = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) edges.push([Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]), i, j]);
  edges.sort((a, b) => a[0] - b[0]);
  const eIndex = new Map<number, number>(); edges.forEach((e, k) => eIndex.set(e[1] * n + e[2], k));
  const eid = (i: number, j: number) => eIndex.get(Math.min(i, j) * n + Math.max(i, j))!;
  // Triangles filtered by their longest edge.
  const tris: Array<{ f: number; cols: number[] }> = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const a = eid(i, j), b = eid(i, k), c = eid(j, k);
    tris.push({ f: Math.max(edges[a][0], edges[b][0], edges[c][0]), cols: [a, b, c].sort((x, y) => y - x) });
  }
  tris.sort((x, y) => x.f - y.f);
  // Edges that create H1 classes: those not merging components (union-find), i.e. negative in H0.
  const parent = Array.from({ length: n }, (_, i) => i), find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const cycleEdge = new Array(edges.length).fill(false);
  edges.forEach((e, k) => { const a = find(e[1]), b = find(e[2]); if (a === b) cycleEdge[k] = true; else parent[a] = b; });
  // Reduce triangle boundary columns (Z2); the pivot is the column's latest-filtered edge.
  const reduced = new Map<number, Set<number>>();
  let best = { birth: 0, death: 0, length: 0 };
  for (const t of tris) {
    const col = new Set(t.cols);
    while (col.size) {
      let low = -1; for (const x of col) if (x > low) low = x;
      const o = reduced.get(low);
      if (!o) {
        reduced.set(low, col);
        const birth = edges[low][0], death = t.f;
        if (cycleEdge[low] && death - birth > best.length) best = { birth, death, length: death - birth };
        break;
      }
      for (const x of o) { if (col.has(x)) col.delete(x); else col.add(x); }
    }
  }
  return best;
}
