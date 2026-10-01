import { describe, expect, it } from 'vitest';
import { skyAt } from '../../src/astro/ephemeris';
import { geoStations, stationHA, zenithEclipse, geoShadowAlong, sunVector, R_GEO, R_EQ } from '../../src/astro/geo';

const CST = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h - 8, mi);
const MIN = 60000;

describe('GEO station chain seen from the anchor station', () => {
  it('the chain spans the sky horizon to horizon: 55 stations, |Δλ| ≤ 81°, zenith station overhead', () => {
    const st = geoStations(skyAt(CST(2026, 10, 1, 12)));
    expect(st.length).toBe(55);
    expect(stationHA(0)).toBe(-0);
    expect(stationHA(81.3)).toBeLessThan(-89);          // the horizon cuts the chain at |Δλ| = acos(R/r) = 81.3°
    expect(stationHA(30)).toBeLessThan(-30);            // parallax: a station 30° east appears further than 30° east
    expect(stationHA(-30)).toBeCloseTo(-stationHA(30), 9);
  });

  it('equinox night: the zenith station is eclipsed ≈ 69.5 min, centred on apparent solar midnight (≈ 00:56 CST)', () => {
    const e = zenithEclipse(CST(2026, 9, 23, 1), skyAt)!;
    expect(e).not.toBeNull();
    expect(Math.abs((e.exit - e.enter) / MIN - 69.5)).toBeLessThan(1.5);
    expect(Math.abs(Math.abs(skyAt(e.mid).sunHA) - 180)).toBeLessThan(0.5);
    expect(Math.abs((e.mid - CST(2026, 9, 23, 0, 56)) / MIN)).toBeLessThan(3);
  });

  it('eclipse season ends ~3 weeks after the equinox; none at the solstice', () => {
    expect(zenithEclipse(CST(2026, 10, 10, 1), skyAt)).not.toBeNull();
    expect(zenithEclipse(CST(2026, 10, 25, 1), skyAt)).toBeNull();
    expect(zenithEclipse(CST(2026, 12, 21, 1), skyAt)).toBeNull();
  });

  it('the shadow region drawn on the sky agrees with the stations it darkens', () => {
    const sky = skyAt(CST(2026, 9, 23, 0, 50)), S = sunVector(sky);
    for (const s of geoStations(sky)) {
      const x = R_GEO * Math.cos(s.dlon * Math.PI / 180) - R_EQ, y = R_GEO * Math.sin(s.dlon * Math.PI / 180), l = Math.hypot(x, y);
      expect(geoShadowAlong([x / l, y / l, 0], S)).toBeCloseTo(s.lit, 6);
    }
    expect(geoStations(sky).some(s => s.lit < 0.01)).toBe(true);
    expect(geoStations(skyAt(CST(2026, 9, 23, 12, 50))).every(s => s.lit === 1)).toBe(true);
  });
});
