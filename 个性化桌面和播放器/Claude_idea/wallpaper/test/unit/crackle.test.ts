import { describe, expect, it } from 'vitest';
import { buildCrackle } from '../../src/instrument/crackle';

const cr = buildCrackle();
const field = (v: number) => v > -45 && v < 45;

describe('汝窑开片 generator', () => {
  it('is deterministic: the same glaze on every load', () => {
    const b = buildCrackle();
    expect(b.count).toBe(cr.count);
    expect(Array.from(b.seg.slice(0, 64))).toEqual(Array.from(cr.seg.slice(0, 64)));
  });

  it('about 150 large cells and about 2000 crab-claw cracks on the visible half of the star field', () => {
    const half = cr.cells.filter(c => c.u < 180 && field(c.v)).length;
    expect(half).toBeGreaterThan(110);
    expect(half).toBeLessThan(200);
    const claws = new Set<string>();
    for (let s = 0; s < cr.count; s++) {
      const o = s * 8; if (cr.seg[o + 6] !== 1) continue;
      const c = cr.cells[cr.seg[o + 7]]; if (c.u < 180 && field(c.v) && cr.seg[o + 4] === 1) claws.add(`${s}`);   // w0 = 1 marks a crack's first segment
    }
    expect(claws.size).toBeGreaterThan(1300);
    expect(claws.size).toBeLessThan(2800);
  });

  it('the crack network is a graph: adjacency is symmetric and wraps around the drum seam', () => {
    cr.cells.forEach((c, i) => c.nb.forEach(j => expect(cr.cells[j].nb).toContain(i)));
    const seam = cr.cells.filter(c => c.u < 8);
    expect(seam.some(c => c.nb.some(j => cr.cells[j].u > 350))).toBe(true);
  });

  it('cracks stay short on the drum (segments ≤ 1.5° so they can be projected piecewise onto the cylinder)', () => {
    let worst = 0;
    for (let s = 0; s < cr.count; s++) { const o = s * 8; worst = Math.max(worst, Math.hypot(cr.seg[o + 2] - cr.seg[o], cr.seg[o + 3] - cr.seg[o + 1])); }
    expect(worst).toBeLessThan(1.5 * Math.SQRT2);
  });
});
