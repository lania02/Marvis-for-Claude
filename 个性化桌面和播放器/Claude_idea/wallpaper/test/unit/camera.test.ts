import { describe, expect, it } from 'vitest';
import { WindowCamera } from '../../src/window/camera';

describe('window camera', () => {
  it('unprojectToPlane inverts project on the anchor plane', () => {
    const cam = new WindowCamera(); cam.resize(2560, 1600);
    for (const [sx, sy] of [[300, 200], [1690, 640], [2400, 1200], [1000, 1500]]) {
      const p = cam.unprojectToPlane(sx, sy), q = cam.project(p[0], p[1], p[2]);
      expect(q.x).toBeCloseTo(sx, 3); expect(q.y).toBeCloseTo(sy, 3);
    }
  });
  it('the tether stands at 66% of the width', () => {
    const cam = new WindowCamera(); cam.resize(2560, 1600);
    expect(cam.project(0, 150, -100).x / 2560).toBeCloseTo(0.66, 5);
  });
});
