import { describe, expect, it } from 'vitest';
import { h1Persistence, var1MaxEig, tauHat } from '../../src/sim/metrics';
import { mulberry32, gauss } from '../../src/core/rng';

describe('metrics', () => {
  it('H1: points on a ring have one long bar; a tight cluster has none', () => {
    const ring = Array.from({ length: 20 }, (_, i) => [Math.cos((i / 20) * 2 * Math.PI) * 10, Math.sin((i / 20) * 2 * Math.PI) * 10] as [number, number]);
    const r = h1Persistence(ring);
    expect(r.length).toBeGreaterThan(8);             // hole born ~3.1 (neighbour spacing), dies ~17 (diameter-scale)
    const rng = mulberry32(3);
    const blob = Array.from({ length: 20 }, () => [gauss(rng), gauss(rng)] as [number, number]);
    expect(h1Persistence(blob).length).toBeLessThan(1.0);
  });
  it('VAR(1) recovers the eigenvalue of a known AR process', () => {
    const rng = mulberry32(5); const xs: Array<[number, number]> = [[0, 0]];
    for (let t = 1; t < 4000; t++) { const [a, b] = xs[t - 1]; xs.push([0.8 * a + 0.1 * gauss(rng), 0.5 * b + 0.1 * gauss(rng)]); }
    expect(var1MaxEig(xs)).toBeCloseTo(0.8, 1);
    expect(tauHat(Math.exp(-1), 1.5)).toBeCloseTo(1.5, 5);
  });
});
