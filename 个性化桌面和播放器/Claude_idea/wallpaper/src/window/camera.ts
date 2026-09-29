// The window camera: on the ground ~100 m ENE of the anchor, facing azimuth 245° (WSW), pitched up 45°,
// vertical FOV 44°, with a shifted lens so the tether stands at 66% of the frame width.
// World frame: y up, −z = facing direction (az 245°), +x = az 335°. Tether axis at (0, y, −100).
import { lookAt, mul, perspective, Mat4 } from '../gl/mat4';

export const CAM = { az: 245, pitchDeg: 45, fovDeg: 44, tetherX: 0.66, anchorDist: 100 } as const;
const D2R = Math.PI / 180;

export class WindowCamera {
  view!: Mat4; proj!: Mat4; vp!: Mat4; readonly eye = [0, 0, 0];
  w = 1; h = 1;
  resize(w: number, h: number) {
    this.w = w; this.h = h;
    const p = CAM.pitchDeg * D2R;
    this.view = lookAt(this.eye, [0, Math.sin(p), -Math.cos(p)], [0, 1, 0]);
    this.proj = perspective(CAM.fovDeg * D2R, w / h, 1, 5000);
    this.proj[8] = -(2 * CAM.tetherX - 1);               // lens shift
    this.vp = mul(this.proj, this.view);
  }
  /** World → device pixels (origin top-left) and view depth. */
  project(x: number, y: number, z: number): { x: number; y: number; w: number } {
    const m = this.vp, cx = m[0] * x + m[4] * y + m[8] * z + m[12], cy = m[1] * x + m[5] * y + m[9] * z + m[13], cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    return { x: (cx / cw * 0.5 + 0.5) * this.w, y: (1 - (cy / cw * 0.5 + 0.5)) * this.h, w: cw };
  }
  /** Ray through a device pixel intersected with the vertical plane z = zPlane (the anchor plane). */
  unprojectToPlane(sx: number, sy: number, zPlane = -CAM.anchorDist): [number, number, number] {
    const ndcX = (sx / this.w) * 2 - 1, ndcY = 1 - (sy / this.h) * 2;
    const f = 1 / Math.tan((CAM.fovDeg * D2R) / 2), aspect = this.w / this.h;
    const xe = (ndcX - (2 * CAM.tetherX - 1)) * aspect / f, ye = ndcY / f;   // eye-space direction with z = -1 (undo the lens shift)
    const p = CAM.pitchDeg * D2R;
    // eye basis: x = (1,0,0), y = (0, cos p, sin p), -z = forward (0, sin p, -cos p)
    const d = [xe, ye * Math.cos(p) + Math.sin(p), ye * Math.sin(p) - Math.cos(p)];
    const t = zPlane / d[2];
    return [d[0] * t, d[1] * t, d[2] * t];
  }
  /** Horizontal direction (unit, y = 0) toward a compass azimuth, in world coordinates. */
  static azDir(azDeg: number, climb = 0): [number, number, number] {
    const d = (azDeg - CAM.az) * D2R, v = [Math.sin(d), climb, -Math.cos(d)], l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  }
}
