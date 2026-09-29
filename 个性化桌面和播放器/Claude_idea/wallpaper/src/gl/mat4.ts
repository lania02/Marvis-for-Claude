// Minimal column-major 4x4 matrix helpers (WebGL layout).
export type Mat4 = Float32Array;
export const ident = (): Mat4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export function mul(a: Mat4, b: Mat4, out: Mat4 = new Float32Array(16)): Mat4 {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}
export const translate = (x: number, y: number, z: number): Mat4 => { const m = ident(); m[12] = x; m[13] = y; m[14] = z; return m; };
export function rotX(t: number): Mat4 { const c = Math.cos(t), s = Math.sin(t), m = ident(); m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m; }
export function rotY(t: number): Mat4 { const c = Math.cos(t), s = Math.sin(t), m = ident(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; }
export function rotZ(t: number): Mat4 { const c = Math.cos(t), s = Math.sin(t), m = ident(); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; }
/** Rotation about pivot p: T(p) · R · T(-p). */
export const about = (p: [number, number, number], r: Mat4): Mat4 => mul(translate(p[0], p[1], p[2]), mul(r, translate(-p[0], -p[1], -p[2])));

export function perspective(fovy: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
  m[0] = f / aspect; m[5] = f; m[10] = (far + near) / (near - far); m[11] = -1; m[14] = (2 * far * near) / (near - far);
  return m;
}
export function lookAt(eye: number[], at: number[], up: number[]): Mat4 {
  const z = norm(sub(eye, at)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
/** Basis matrix whose x axis points along `fwd` with up ≈ `up`, placed at `pos`. */
export function frame(pos: number[], fwd: number[], up: number[]): Mat4 {
  const x = norm(fwd), z = norm(cross(x, up)), y = cross(z, x);
  return new Float32Array([x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, pos[0], pos[1], pos[2], 1]);
}
export const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: number[]) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
