// Procedural red-crowned crane (Grus japonensis): mesh + 12-bone rig + pose function.
// Frame: x forward, y up, z to the bird's right. Units: metres (body+neck+bill ≈ 1.5 m, span ≈ 2.4 m).
// Biology kept: white primaries (wing tips), black secondaries/tertials (inner trailing edge), black neck,
// red crown, olive bill, dark legs trailing straight back in flight, neck held straight.
import { about, ident, mul, rotX, rotY, rotZ, Mat4 } from '../gl/mat4';

export const COLOR = { WHITE: 0, BLACK: 1, RED: 2, BILL: 3, LEG: 4 } as const;
// Part codes feed the ink-line pass: a line is drawn wherever the code changes, so each primary gets its own code.
export const PART = { BODY: 1, NECK: 2, HEAD: 3, WING_L: 4, WING_R: 5, LEG: 6, TAIL: 7, PRIMARY: 8 } as const;
export const B = { BODY: 0, NECK: 1, HEAD: 2, HUM_L: 3, FORE_L: 4, HAND_L: 5, HUM_R: 6, FORE_R: 7, HAND_R: 8, LEG_L: 9, LEG_R: 10, TAIL: 11 } as const;
export const BONES = 12;

export interface Mesh { pos: Float32Array; nrm: Float32Array; attr: Uint8Array; count: number }

type V3 = [number, number, number];
const P = { shoulder: 0.1, shoulderY: 0.045, shoulderZ: 0.1, elbowZ: 0.46, wristZ: 0.86 };
export const PIVOT = {
  neck: [0.26, 0.02, 0] as V3, head: [0.76, 0.03, 0] as V3,
  shL: [P.shoulder, P.shoulderY, -P.shoulderZ] as V3, elL: [0.12, P.shoulderY, -P.elbowZ] as V3, wrL: [0.1, P.shoulderY, -P.wristZ] as V3,
  shR: [P.shoulder, P.shoulderY, P.shoulderZ] as V3, elR: [0.12, P.shoulderY, P.elbowZ] as V3, wrR: [0.1, P.shoulderY, P.wristZ] as V3,
  legL: [-0.16, -0.05, -0.05] as V3, legR: [-0.16, -0.05, 0.05] as V3, tail: [-0.3, 0.01, 0] as V3,
};

class Builder {
  pos: number[] = []; nrm: number[] = []; attr: number[] = [];
  tri(a: V3, b: V3, c: V3, color: number, bone: number, part: number) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const p of [a, b, c]) { this.pos.push(...p); this.nrm.push(n[0] / l, n[1] / l, n[2] / l); this.attr.push(color, bone, part, 0); }
  }
  quad(a: V3, b: V3, c: V3, d: V3, color: number, bone: number, part: number) { this.tri(a, b, c, color, bone, part); this.tri(a, c, d, color, bone, part); }
  /** Ellipsoid via lat-long grid, optional per-vertex color function. */
  ellipsoid(c: V3, r: V3, bone: number, part: number, color: number | ((p: V3) => number), nu = 14, nv = 9, taper = 0) {
    const pt = (i: number, j: number): V3 => { const th = (i / nu) * Math.PI * 2, ph = (j / nv) * Math.PI - Math.PI / 2;
      const k = 1 - taper * Math.max(0, Math.sin(ph));          // narrower toward +x (the chest)
      return [c[0] + r[0] * Math.sin(ph), c[1] + r[1] * k * Math.cos(ph) * Math.cos(th), c[2] + r[2] * k * Math.cos(ph) * Math.sin(th)]; };
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = pt(i, j), b = pt(i + 1, j), cc = pt(i + 1, j + 1), d = pt(i, j + 1);
      const mid: V3 = [(a[0] + cc[0]) / 2, (a[1] + cc[1]) / 2, (a[2] + cc[2]) / 2];
      const col = typeof color === 'number' ? color : color(mid);
      this.quad(a, d, cc, b, col, bone, part);
    }
  }
  /** Tapered tube along a polyline. */
  tube(pts: V3[], radii: number[], bone: number, part: number, color: number, sides = 8) {
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1], ra = radii[k], rb = radii[k + 1];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(d[0], d[1], d[2]);
      const t = [d[0] / l, d[1] / l, d[2] / l], up = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      let n1 = [t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]];
      const ln = Math.hypot(n1[0], n1[1], n1[2]); n1 = n1.map(x => x / ln);
      const n2 = [t[1] * n1[2] - t[2] * n1[1], t[2] * n1[0] - t[0] * n1[2], t[0] * n1[1] - t[1] * n1[0]];
      const ring = (p: V3, r: number, s: number): V3 => { const q = (s / sides) * Math.PI * 2;
        return [p[0] + r * (Math.cos(q) * n1[0] + Math.sin(q) * n2[0]), p[1] + r * (Math.cos(q) * n1[1] + Math.sin(q) * n2[1]), p[2] + r * (Math.cos(q) * n1[2] + Math.sin(q) * n2[2])]; };
      for (let s = 0; s < sides; s++) this.quad(ring(a, ra, s), ring(b, rb, s), ring(b, rb, s + 1), ring(a, ra, s + 1), color, bone, part);
    }
  }
  /** Double-sided cambered wing panel between two spanwise stations; black band on the trailing `blackFrac` of chord. */
  wingPanel(z0: number, z1: number, lead: [number, number], trail: [number, number], side: 1 | -1, bone: number, part: number, blackFrac: [number, number], nx = 4, nz = 4) {
    const camber = 0.035;
    const pt = (i: number, k: number): V3 => {
      const u = k / nz, z = z0 + (z1 - z0) * u, le = lead[0] + (lead[1] - lead[0]) * u, te = trail[0] + (trail[1] - trail[0]) * u, f = i / nx;
      const x = le + (te - le) * f;
      return [x, P.shoulderY + camber * Math.sin(Math.PI * f) * (1 - 0.5 * u), side * z];
    };
    for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
      const a = pt(i, k), b = pt(i + 1, k), c = pt(i + 1, k + 1), d = pt(i, k + 1);
      const u = (k + 0.5) / nz, bf = blackFrac[0] + (blackFrac[1] - blackFrac[0]) * u;
      const col = (i + 0.5) / nx > 1 - bf ? COLOR.BLACK : COLOR.WHITE;
      if (side > 0) { this.quad(a, b, c, d, col, bone, part); this.quad(a, d, c, b, col, bone, part); }
      else { this.quad(a, d, c, b, col, bone, part); this.quad(a, b, c, d, col, bone, part); }
    }
  }
  /** Feather-tip scallops along a trailing edge (x = te at spanwise z), giving the 工笔 feather rhythm. */
  scallops(z0: number, z1: number, trail: [number, number], side: 1 | -1, bone: number, part: number, n: number, depth: number) {
    for (let k = 0; k < n; k++) {
      const u0 = k / n, u1 = (k + 1) / n, um = (u0 + u1) / 2;
      const te = (u: number) => trail[0] + (trail[1] - trail[0]) * u, z = (u: number) => side * (z0 + (z1 - z0) * u);
      const y = P.shoulderY;
      const a: V3 = [te(u0), y, z(u0)], b: V3 = [te(u1), y, z(u1)], tip: V3 = [te(um) - depth, y - 0.004, z(um + 0.12 / n)];
      this.tri(a, tip, b, COLOR.BLACK, bone, part); this.tri(a, b, tip, COLOR.BLACK, bone, part);
    }
  }
  build(): Mesh {
    return { pos: new Float32Array(this.pos), nrm: new Float32Array(this.nrm), attr: new Uint8Array(this.attr), count: this.pos.length / 3 };
  }
}

export function buildCrane(): Mesh {
  const g = new Builder();
  g.ellipsoid([-0.02, 0, 0], [0.33, 0.12, 0.13], B.BODY, PART.BODY, COLOR.WHITE, 16, 10, 0.55);
  // Neck: black, straight, slightly rising; white nape stripe is on the top-back of the upper neck.
  g.tube([[0.2, 0.02, 0], [0.4, 0.025, 0], [0.58, 0.03, 0], [0.74, 0.032, 0]], [0.05, 0.04, 0.034, 0.03], B.NECK, PART.NECK, COLOR.BLACK);
  g.ellipsoid([0.8, 0.032, 0], [0.07, 0.042, 0.038], B.HEAD, PART.HEAD, p => (p[1] > 0.058 && p[0] > 0.77 ? COLOR.RED : p[0] < 0.77 && p[1] > 0.035 ? COLOR.WHITE : COLOR.BLACK), 12, 8);
  g.tube([[0.86, 0.03, 0], [0.97, 0.026, 0], [1.05, 0.022, 0]], [0.019, 0.013, 0.004], B.HEAD, PART.HEAD, COLOR.BILL, 6);
  for (const [s, bone] of [[-1, B.LEG_L], [1, B.LEG_R]] as const) {
    g.tube([[-0.16, -0.05, 0.05 * s], [-0.5, -0.058, 0.045 * s], [-0.82, -0.064, 0.04 * s], [-0.9, -0.066, 0.04 * s]], [0.016, 0.011, 0.01, 0.009], bone, PART.LEG, COLOR.LEG, 6);
  }
  // Tail: short white fan.
  for (let k = -3; k < 3; k++) {
    const a = (k / 3) * 0.5, b = ((k + 1) / 3) * 0.5;
    g.tri([-0.28, 0.01, 0], [-0.44, 0.012, Math.sin(a) * 0.14], [-0.44, 0.012, Math.sin(b) * 0.14], COLOR.WHITE, B.TAIL, PART.TAIL);
    g.tri([-0.28, 0.01, 0], [-0.44, 0.012, Math.sin(b) * 0.14], [-0.44, 0.012, Math.sin(a) * 0.14], COLOR.WHITE, B.TAIL, PART.TAIL);
  }
  for (const side of [1, -1] as const) {
    const [hum, fore, hand, part] = side > 0 ? [B.HUM_R, B.FORE_R, B.HAND_R, PART.WING_R] : [B.HUM_L, B.FORE_L, B.HAND_L, PART.WING_L];
    // Broad inner wing (long secondaries), rounded wrist, then the hand. The black band is the
    // secondaries + tertials on the inner trailing edge; the primaries (hand + fingers) are white.
    g.wingPanel(0.06, P.elbowZ, [0.17, 0.16], [-0.38, -0.33], side, hum, part, [0.55, 0.5]);
    g.wingPanel(P.elbowZ, P.wristZ, [0.16, 0.13], [-0.33, -0.26], side, fore, part, [0.5, 0.42]);
    g.wingPanel(P.wristZ, 1.0, [0.13, 0.06], [-0.26, -0.18], side, hand, part, [0.0, 0.0], 3, 2);
    g.scallops(0.06, P.elbowZ, [-0.38, -0.33], side, hum, part, 6, 0.05);
    g.scallops(P.elbowZ, P.wristZ, [-0.33, -0.26], side, fore, part, 6, 0.045);
    // Ten primaries, overlapping at the base along the hand's trailing edge; only the tips separate
    // into "fingers". Outer primaries point outward, inner ones sweep back.
    for (let k = 0; k < 10; k++) {
      const f = k / 9;
      const base: V3 = [0.02 - 0.2 * f, P.shoulderY - 0.004 * k, side * (1.0 - 0.14 * f)];
      const ang = 0.12 + 0.62 * f, len = 0.36 - 0.12 * f;
      const dx = -Math.sin(ang), dz = side * Math.cos(ang);
      const px = -dz * side, pz = dx * side;                      // in-plane perpendicular
      const wBase = 0.085, wMid = 0.07, wTip = 0.018;
      const at = (t: number, w: number, s: 1 | -1): V3 => [base[0] + dx * len * t + px * w * s / 2, base[1] - 0.012 * f * t, base[2] + dz * len * t + pz * w * s / 2];
      const prim = PART.PRIMARY + (k % 4) + (side > 0 ? 4 : 0);
      const a0 = at(0, wBase, 1), b0 = at(0, wBase, -1), a1 = at(0.72, wMid, 1), b1 = at(0.72, wMid, -1), tip = at(1, wTip, 1), tip2 = at(1, wTip, -1);
      for (const [p, q, r2, s2] of [[a0, b0, b1, a1], [a1, b1, tip2, tip]] as [V3, V3, V3, V3][]) {
        g.quad(p, q, r2, s2, COLOR.WHITE, hand, prim); g.quad(p, s2, r2, q, COLOR.WHITE, hand, prim);
      }
    }
  }
  return g.build();
}

export interface Pose {
  flap: number;        // stroke phase, rad
  amp: number;         // 0 = glide, 1 = full flapping
  bank: number;        // roll, rad (+ = right wing down)
  pitch: number;       // body pitch, rad
  fold: number;        // 0 = open, 1 = folded (standing)
  legsDown: number;    // 0 = trailing, 1 = hanging (landing / standing)
}

/** Bone matrices (model space) for a pose. Head is stabilised: it counter-rotates body bank and pitch. */
export function poseBones(p: Pose, out: Float32Array = new Float32Array(16 * BONES)): Float32Array {
  const ph = p.flap + 0.3 * Math.sin(p.flap);                    // downstroke slightly longer than upstroke
  const a = p.amp, dihedral = 0.1 * (1 - a);
  const shoulder = a * 0.62 * Math.cos(ph) + dihedral;          // + raises the wing
  const elbow = a * 0.28 * Math.cos(ph - 0.6);
  const wristUp = a * 0.42 * Math.cos(ph - 1.1);
  const sweep = a * 0.55 * Math.max(0, Math.sin(ph)) + 0.12 * (1 - a);   // hand sweeps back on the upstroke
  const fold = p.fold;
  const bob = -0.025 * a * Math.sin(ph);
  const body = mul(rotX(p.bank), mul(rotZ(p.pitch), mul(ident(), new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, bob, 0, 1]))));
  const set = (i: number, m: Mat4) => out.set(m, i * 16);
  set(B.BODY, body);
  set(B.NECK, mul(body, about(PIVOT.neck, rotZ(-0.02 * a * Math.cos(ph) + fold * 1.2))));
  const head = mul(body, about(PIVOT.neck, rotZ(fold * 1.2)));
  set(B.HEAD, mul(head, about(PIVOT.head, mul(rotX(-p.bank * 0.85), rotZ(-p.pitch * 0.85 - fold * 1.15)))));
  for (const side of [1, -1] as const) {
    const [hum, fore, hand, sh, el, wr] = side > 0 ? [B.HUM_R, B.FORE_R, B.HAND_R, PIVOT.shR, PIVOT.elR, PIVOT.wrR] : [B.HUM_L, B.FORE_L, B.HAND_L, PIVOT.shL, PIVOT.elL, PIVOT.wrL];
    // Folding for standing: humerus back and down, forearm and hand folded along the body.
    const mHum = mul(body, about(sh, mul(rotX(-side * (shoulder * (1 - fold) - 0.35 * fold)), rotY(side * 1.25 * fold))));
    const mFore = mul(mHum, about(el, mul(rotX(-side * elbow * (1 - fold)), rotY(-side * 2.6 * fold))));
    const mHand = mul(mFore, about(wr, mul(rotX(-side * wristUp * (1 - fold)), rotY(side * (sweep * (1 - fold) + 2.4 * fold)))));
    set(hum, mHum); set(fore, mFore); set(hand, mHand);
  }
  for (const [bone, pv] of [[B.LEG_L, PIVOT.legL], [B.LEG_R, PIVOT.legR]] as const) set(bone, mul(body, about(pv, rotZ(-1.45 * p.legsDown))));
  set(B.TAIL, mul(body, about(PIVOT.tail, rotZ(0.05 * a * Math.sin(ph)))));
  return out;
}
