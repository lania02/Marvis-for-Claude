import { describe, expect, it } from 'vitest';
import { moonGeocentric, moonPhase, topocentric } from '../../src/astro/moon';
import { precessJ2000 } from '../../src/astro/precess';

describe('Moon (Meeus ch. 47/48) and precession (ch. 21) against the textbook worked examples', () => {
  it('Example 47.a — 1992 April 12, 0h TD: λ, β, Δ', () => {
    const m = moonGeocentric(2448724.5);
    expect(m.lam).toBeCloseTo(133.162655, 4);
    expect(m.bet).toBeCloseTo(-3.229126, 4);
    expect(Math.abs(m.dist - 368409.7)).toBeLessThan(0.5);
  });

  it('Example 48.a — illuminated fraction 0.6786 and bright-limb position angle 285.0°', () => {
    const p = moonPhase({ ra: 134.6885, dec: 13.7684, dist: 368410 }, { ra: 20.6579, dec: 8.6964, distKm: 149971520 });
    expect(p.k).toBeCloseTo(0.6786, 3);
    expect(Math.abs(p.chi - 285.0)).toBeLessThan(0.2);
  });

  it('topocentric parallax: ~0.95° toward the horizon at moonrise, none at the zenith', () => {
    // Moon on the celestial equator, rising (H = −90°): the station sees it ≈ 0.95° lower, i.e. further east in RA terms
    const rise = topocentric(100, 0, 384400, 10);
    expect(Math.abs(((rise.ra - 100 + 540) % 360) - 180)).toBeGreaterThan(0.9);
    expect(Math.abs(((rise.ra - 100 + 540) % 360) - 180)).toBeLessThan(1.0);
    const over = topocentric(100, 0, 384400, 100);
    expect(over.ra).toBeCloseTo(100, 6);
    expect(over.dec).toBeCloseTo(0, 6);
  });

  it('Example 21.b — θ Persei precessed to 2028 Nov 13.19 TD (with proper motion)', () => {
    const a0 = (2 + 44 / 60 + 11.986 / 3600) * 15, d0 = 49 + 13 / 60 + 42.48 / 3600;
    const pmra = 0.03425 * 15 * Math.cos((d0 * Math.PI) / 180);    // s/yr of RA → μα·cos δ in arcsec/yr
    const p = precessJ2000(a0, d0, pmra, -0.0895, 2462088.69);
    expect(p.ra).toBeCloseTo((2 + 46 / 60 + 11.331 / 3600) * 15, 4);
    expect(p.dec).toBeCloseTo(49 + 20 / 60 + 54.54 / 3600, 4);
  });
});
