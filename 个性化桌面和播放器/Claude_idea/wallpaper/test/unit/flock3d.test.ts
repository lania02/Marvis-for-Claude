import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Flock } from '../../src/sim/flock3d';

const ref = JSON.parse(readFileSync(new URL('./flock-reference.json', import.meta.url), 'utf8')) as { axis_rot_c1_5: number[]; escape_frac_c5: number };

function run(c: number, seconds: number, seed: number) {
  const f = new Flock(undefined, seed);
  for (let i = 0; i < 20 / f.P.tau; i++) f.step(0.5);
  for (let i = 0; i < seconds / f.P.tau; i++) f.step(c);
  return f.order();
}

/** Two-sample Kolmogorov–Smirnov: returns an asymptotic p-value. */
function ks(a: number[], b: number[]) {
  const x = [...a].sort((p, q) => p - q), y = [...b].sort((p, q) => p - q);
  let i = 0, j = 0, d = 0;
  while (i < x.length && j < y.length) { if (x[i] <= y[j]) i++; else j++; d = Math.max(d, Math.abs(i / x.length - j / y.length)); }
  const ne = (x.length * y.length) / (x.length + y.length), lam = (Math.sqrt(ne) + 0.12 + 0.11 / Math.sqrt(ne)) * d;
  let p = 0; for (let k = 1; k < 100; k++) p += 2 * (-1) ** (k - 1) * Math.exp(-2 * k * k * lam * lam);
  return Math.max(0, Math.min(1, p));
}

describe('flock3d (TS port of couzin.py)', () => {
  it('is deterministic for a given seed', () => {
    const a = run(1.5, 10, 7), b = run(1.5, 10, 7);
    expect(a).toEqual(b);
  });

  it('matches the Python reference distribution of milling strength at c = 1.5 (KS p > 0.05)', () => {
    const ts = Array.from({ length: 60 }, (_, k) => run(1.5, 60, 100 + k).axisRot);
    expect(ks(ts, ref.axis_rot_c1_5)).toBeGreaterThan(0.05);
  }, 60000);

  it('escapes the thermal at c = 5 about as often as the Python model (±0.15)', () => {
    const esc = Array.from({ length: 60 }, (_, k) => run(5, 80, 500 + k).escape > 18);
    const frac = esc.filter(Boolean).length / esc.length;
    expect(Math.abs(frac - ref.escape_frac_c5)).toBeLessThan(0.15);
  }, 60000);
});
