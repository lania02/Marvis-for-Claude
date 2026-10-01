import { describe, expect, it } from 'vitest';
import { drumGeom, project, unproject, INS } from '../../src/instrument/layout';
import { catalogAt, lodgeOf, ruSu, GU } from '../../src/astro/catalog';
import { skyAt } from '../../src/astro/ephemeris';

const g = drumGeom(1920, 1080);
const CST = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h - 8, mi);

describe('the drum: a cylinder whose limbs are the horizons', () => {
  it('east horizon (HA −90°) is the left limb, west (HA +90°) the right, the meridian the centre', () => {
    const lst = 123;
    expect(project(g, lst, lst + 90, 0).x).toBeCloseTo(INS.x0 * 1920, 6);
    expect(project(g, lst, lst - 90, 0).x).toBeCloseTo(INS.x1 * 1920, 6);
    expect(project(g, lst, lst, 0).x).toBeCloseTo(g.xc, 6);
    expect(project(g, lst, lst + 180, 0).front).toBeLessThan(0);            // the far side is hidden
    expect(project(g, lst, 0, 45).y).toBeCloseTo(INS.fieldTop * 1080, 6);
  });

  it('stars rise at the left and move right as sidereal time advances', () => {
    const a = project(g, 100, 150, 10), b = project(g, 101, 150, 10);
    expect(b.x).toBeGreaterThan(a.x);
  });

  it('screen ↔ (hour angle, declination) round-trips', () => {
    for (const [ha, dec] of [[-80, 30], [0, 0], [42.5, -37]]) {
      const p = project(g, 200, 200 - ha, dec), q = unproject(g, p.x, p.y)!;
      expect(q.ha).toBeCloseTo(ha, 6); expect(q.dec).toBeCloseTo(dec, 6);
    }
  });
});

describe('二十八宿 from the precessed determinative stars', () => {
  const cat = catalogAt(CST(2026, 10, 1, 12));
  it('28 lodges whose 宿度 add up to a full circle of 365¼ 古度', () => {
    expect(cat.lodges.length).toBe(28);
    expect(cat.lodges.reduce((s, l) => s + l.span * GU, 0)).toBeCloseTo(365.25, 6);
  });

  it('modern positions put 参 before 觜 (the Qing reordering) and 井 is the widest lodge', () => {
    const order = cat.lodges.map(l => l.zh).join('');
    expect(order.indexOf('参')).toBe(order.indexOf('觜') - 1);
    const widest = cat.lodges.reduce((a, b) => (b.span > a.span ? b : a));
    expect(widest.zh).toBe('井');
    expect(widest.span * GU).toBeGreaterThan(28);
  });

  it('the culminating lodge (中星): Spica on the meridian means 角宿; traditional coordinates of Betelgeuse', () => {
    const spica = cat.stars.find(s => s.hr === 5056)!;
    expect(lodgeOf(spica.ra + 0.5, cat.lodges).zh).toBe('角');
    const betel = cat.stars.find(s => s.zh === '参宿四')!, r = ruSu(betel.ra, betel.dec, cat.lodges);
    expect(r.lodge).toBe('觜');                                     // east of λ Ori, so in 觜's span today
    expect(r.quji).toBeCloseTo((90 - betel.dec) * GU, 6);
  });

  it('stars are precessed to the date (Spica ~0.36° east of its J2000 RA in 2026)', () => {
    const spica = cat.stars.find(s => s.hr === 5056)!;
    expect(spica.ra - 201.298).toBeGreaterThan(0.3);
    expect(spica.ra - 201.298).toBeLessThan(0.45);
  });

  it('the instrument and the window share one sky: same Moon for both', () => {
    const s = skyAt(CST(2026, 10, 26, 22));
    expect(s.illum).toBeGreaterThan(0.98);                          // full moon night of 2026-10-26
  });
});
