// Tether ribbon and tension collar as meshes for the 工笔 renderer (same depth buffer as the cranes, so
// cranes on the far side of the orbit pass behind the tether and near ones in front of it).
import { Mesh } from '../crane/rig';

const TETHER_COLOR = 5, BRONZE = 6, PART_TETHER = 20, PART_RING = 21;

function builder() {
  const pos: number[] = [], nrm: number[] = [], attr: number[] = [];
  const tri = (a: number[], b: number[], c: number[], color: number, part: number) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const p of [a, b, c]) { pos.push(p[0], p[1], p[2]); nrm.push(n[0] / l, n[1] / l, n[2] / l); attr.push(color, 0, part, 0); }
  };
  const quad = (a: number[], b: number[], c: number[], d: number[], color: number, part: number) => { tri(a, b, c, color, part); tri(a, c, d, color, part); tri(a, c, b, color, part); tri(a, d, c, color, part); };
  const build = (): Mesh => ({ pos: new Float32Array(pos), nrm: new Float32Array(nrm), attr: new Uint8Array(attr), count: pos.length / 3 });
  return { quad, build };
}

/** Carbon-nanotube ribbon, 1 m wide, twisting once per 200 m; from the anchor top (y0) to far above the frame. */
export function buildTether(y0: number, y1 = 1400, width = 1.0): Mesh {
  const b = builder(), seg = 160;
  const at = (y: number, s: number) => { const t = (y / 200) * Math.PI * 2; return [Math.cos(t) * width * 0.5 * s, y, Math.sin(t) * width * 0.5 * s]; };
  for (let k = 0; k < seg; k++) {
    const ya = y0 + (y1 - y0) * (k / seg) ** 1.6, yb = y0 + (y1 - y0) * ((k + 1) / seg) ** 1.6;   // denser near the ground
    b.quad(at(ya, -1), at(ya, 1), at(yb, 1), at(yb, -1), TETHER_COLOR, PART_TETHER);
    // a narrow core at 90° so the ribbon never vanishes when it turns edge-on
    const core = (y: number, s: number) => { const t = (y / 200) * Math.PI * 2 + Math.PI / 2; return [Math.cos(t) * width * 0.18 * s, y, Math.sin(t) * width * 0.18 * s]; };
    b.quad(core(ya, -1), core(ya, 1), core(yb, 1), core(yb, -1), TETHER_COLOR, PART_TETHER);
  }
  return b.build();
}

/** Bronze tension collar: a short cylinder (r = 3 m, h = 3 m) around the tether at height y. */
export function buildCollar(y: number, r = 2.2, h = 2.2): Mesh {
  const b = builder(), n = 28;
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
    const p = (a: number, yy: number, rr = r) => [Math.cos(a) * rr, yy, Math.sin(a) * rr];
    b.quad(p(a0, y - h / 2), p(a1, y - h / 2), p(a1, y + h / 2), p(a0, y + h / 2), BRONZE, PART_RING);
    b.quad(p(a0, y - h / 2), p(a1, y - h / 2), p(a1, y - h / 2, 0.6), p(a0, y - h / 2, 0.6), BRONZE, PART_RING);
  }
  return b.build();
}
