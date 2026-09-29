import { describe, expect, it } from 'vitest';
import { skyAt, findSunset, geoShadowed, terminatorHeight, GEO_SHADOW_DEG } from '../../src/astro/ephemeris';

const CST = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h - 8, mi);

describe('ephemeris at the anchor station (0°, 104°E)', () => {
  it('sun declination is ~0 at the 2026 September equinox (2026-09-23 00:05 UTC)', () => {
    expect(Math.abs(skyAt(Date.UTC(2026, 8, 23, 0, 5)).sun.dec)).toBeLessThan(0.05);
  });

  it('solar noon on 2026-09-29 falls near 12:54 CST (104°E, equation of time ≈ +10 min)', () => {
    let best = 0, bestAbs = 1e9;
    for (let m = 12 * 60 + 30; m <= 13 * 60 + 20; m++) {
      const ha = Math.abs(skyAt(CST(2026, 9, 29, 0, m)).sunHA);
      if (ha < bestAbs) { bestAbs = ha; best = m; }
    }
    expect(Math.abs(best - (12 * 60 + 54))).toBeLessThanOrEqual(2);
  });

  it('sunset on 2026-09-29 is between 18:50 and 19:05 CST', () => {
    const t = findSunset(CST(2026, 9, 29, 16), CST(2026, 9, 29, 21));
    const min = (t - CST(2026, 9, 29, 0)) / 60000;
    expect(min).toBeGreaterThan(18 * 60 + 50);
    expect(min).toBeLessThan(19 * 60 + 5);
  });

  it('the zenith GEO station is eclipsed near local solar midnight in eclipse season, not at noon', () => {
    expect(geoShadowed(0, skyAt(CST(2026, 9, 29, 0, 54)))).toBe(true);
    expect(geoShadowed(0, skyAt(CST(2026, 9, 29, 12, 54)))).toBe(false);
  });

  it('no GEO eclipse near the solstice (sun declination ≫ 8.69°)', () => {
    for (let m = 0; m < 24 * 60; m += 10) expect(geoShadowed(0, skyAt(CST(2026, 12, 21, 0, m)))).toBe(false);
    expect(GEO_SHADOW_DEG).toBeCloseTo(8.69, 2);
  });

  it('terminator height is 0 before sunset and rises monotonically after', () => {
    expect(terminatorHeight(1)).toBe(0);
    const a = terminatorHeight(-1), b = terminatorHeight(-2);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
  });
});
