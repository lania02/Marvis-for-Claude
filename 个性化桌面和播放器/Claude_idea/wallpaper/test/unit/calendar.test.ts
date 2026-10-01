import { describe, expect, it } from 'vitest';
import { sunAtLongitude, newMoon, lunarDate, lunarText, solarTermAt, shichen, cstDay, TERMS } from '../../src/astro/calendar';

const MIN = 60000, DAY = 86400000;
const cst = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h - 8);

describe('solar terms', () => {
  it('2026 equinoxes and solstices within 1.5 min of the published instants (UTC, rounded to the minute)', () => {
    const cases: [number, number][] = [[0, Date.UTC(2026, 2, 20, 14, 46)], [90, Date.UTC(2026, 5, 21, 8, 24)], [180, Date.UTC(2026, 8, 23, 0, 5)], [270, Date.UTC(2026, 11, 21, 20, 50)]];
    for (const [lam, t] of cases) expect(Math.abs(sunAtLongitude(lam, t - 3 * DAY) - t)).toBeLessThan(1.5 * MIN);
  });

  it('names the term in effect and the next one: 2026-10-01 is in 秋分, next 寒露 on Oct 8 (CST)', () => {
    const s = solarTermAt(cst(2026, 10, 1));
    expect(s.name).toBe('秋分');
    expect(s.next.name).toBe('寒露');
    expect(cstDay(s.next.at)).toBe(cstDay(cst(2026, 10, 8)));
    expect(cstDay(solarTermAt(cst(2026, 2, 10)).at)).toBe(cstDay(cst(2026, 2, 4)));   // 立春 2026-02-04
    expect(TERMS[21]).toBe('立春');
  });
});

describe('new moons (Meeus ch. 49)', () => {
  it('Example 49.a — the new moon of 1977 February: JDE 2443192.65118', () => {
    const jde = (newMoon(-283) + 69000) / DAY + 2440587.5;
    expect(Math.abs(jde - 2443192.65118)).toBeLessThan(0.00002);
  });
});

describe('Chinese lunisolar calendar (CST)', () => {
  it('New Year (正月初一) 2026–2040 on the published dates', () => {
    const cny: [number, number, number][] = [[2026, 2, 17], [2027, 2, 6], [2028, 1, 26], [2029, 2, 13], [2030, 2, 3], [2031, 1, 23], [2032, 2, 11], [2033, 1, 31], [2034, 2, 19], [2035, 2, 8], [2036, 1, 28], [2037, 2, 15], [2038, 2, 4], [2039, 1, 24], [2040, 2, 12]];
    for (const [y, m, d] of cny) {
      const l = lunarDate(cst(y, m, d)), prev = lunarDate(cst(y, m, d) - DAY);
      expect([y, l.month, l.leap, l.day]).toEqual([y, 1, false, 1]);
      expect(prev.month).toBe(12);
      expect(prev.year).toBe(y - 1);
    }
  });

  it('leap months: 2025 闰六月, 2028 闰五月, 2031 闰三月, 2033 闰十一月, 2036 闰六月, 2039 闰五月', () => {
    const leapOf = (y: number) => { const s = new Set<number>(); for (let t = cst(y, 1, 1); t < cst(y + 1, 1, 1); t += DAY) { const l = lunarDate(t); if (l.leap) s.add(l.month); } return [...s]; };
    expect(leapOf(2025)).toEqual([6]);
    expect(leapOf(2027)).toEqual([]);
    expect(leapOf(2028)).toEqual([5]);
    expect(leapOf(2031)).toEqual([3]);
    expect(leapOf(2033)).toEqual([11]);
    expect(leapOf(2036)).toEqual([6]);
    expect(leapOf(2039)).toEqual([5]);
  });

  it('中秋 2026 is Sep 25; 2026-10-01 reads 丙午年八月廿一; 17:30 is 酉时', () => {
    expect(lunarDate(cst(2026, 9, 25))).toMatchObject({ month: 8, day: 15, leap: false });
    expect(lunarText(lunarDate(cst(2026, 10, 1)))).toBe('丙午年八月廿一');
    expect(lunarText(lunarDate(cst(2026, 1, 20)))).toBe('乙巳年十二月初二');
    expect(shichen(17 * 60 + 30)).toBe('酉');
    expect(shichen(23 * 60 + 10)).toBe('子');
    expect(shichen(0)).toBe('子');
  });
});
