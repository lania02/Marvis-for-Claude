// Solar terms (节气), new moons (Meeus ch. 49) and the Chinese lunisolar calendar, computed astronomically.
// Dates follow China Standard Time (UTC+8), the calendar's legal meridian. Human time (时辰, dates) always
// follows the wall clock; only the sky follows the station (design plan §5.1).
const D2R = Math.PI / 180;
const mod = (x: number, m: number) => ((x % m) + m) % m;
const DAY = 86400000, CST = 8 * 3600000, DELTA_T_S = 69;   // ΔT ≈ 69 s in the 2020s–2030s
const sin = (d: number) => Math.sin(d * D2R);

export const cstDay = (ms: number) => Math.floor((ms + CST) / DAY);
export const cstDayStart = (day: number) => day * DAY - CST;

// Earth's heliocentric longitude, VSOP87 truncated to the terms of Meeus Appendix III with A ≥ ~25 (×1e-8 rad).
// Rows: [A, B, C] → A cos(B + C τ), τ in Julian millennia (TD) from J2000.
const L0 = [[175347046, 0, 0], [3341656, 4.6692568, 6283.07585], [34894, 4.6261, 12566.1517], [3497, 2.7441, 5753.3849], [3418, 2.8289, 3.5231],
  [3136, 3.6277, 77713.7715], [2676, 4.4181, 7860.4194], [2343, 6.1352, 3930.2097], [1324, 0.7425, 11506.7698], [1273, 2.0371, 529.691],
  [1199, 1.1096, 1577.3435], [990, 5.233, 5884.927], [902, 2.045, 26.298], [857, 3.508, 398.149], [780, 1.179, 5223.694],
  [753, 2.533, 5507.553], [505, 4.583, 18849.228], [492, 4.205, 775.523], [357, 2.92, 0.067], [317, 5.849, 11790.629],
  [284, 1.899, 796.298], [271, 0.315, 10977.079], [243, 0.345, 5486.778], [206, 4.806, 2544.314], [205, 1.869, 5573.143],
  [202, 2.458, 6069.777], [156, 0.833, 213.299], [132, 3.411, 2942.463], [126, 1.083, 20.775], [115, 0.645, 0.98],
  [103, 0.636, 4694.003], [102, 0.976, 15720.839], [102, 4.267, 7.114], [99, 6.21, 2146.17], [98, 0.68, 155.42],
  [86, 5.98, 161000.69], [85, 1.3, 6275.96], [85, 3.67, 71430.7], [80, 1.81, 17260.15], [79, 3.04, 12036.46],
  [75, 1.76, 5088.63], [74, 3.5, 3154.69], [74, 4.68, 801.82], [70, 0.83, 9437.76], [62, 3.98, 8827.39],
  [61, 1.82, 7084.9], [57, 2.78, 6286.6], [56, 4.39, 14143.5], [56, 3.47, 6279.55], [52, 0.19, 12139.55],
  [52, 1.33, 1748.02], [51, 0.28, 5856.48], [49, 0.49, 1194.45], [41, 5.37, 8429.24], [41, 2.4, 19651.05],
  [39, 6.17, 10447.39], [37, 6.04, 10213.29], [37, 2.57, 1059.38], [36, 1.71, 2352.87], [36, 1.78, 6812.77],
  [33, 0.59, 17789.85], [30, 0.44, 83996.85], [30, 2.74, 1349.87], [25, 3.16, 4690.48]];
const L1 = [[628331966747, 0, 0], [206059, 2.678235, 6283.07585], [4303, 2.6351, 12566.1517], [425, 1.59, 3.523], [119, 5.796, 26.298],
  [109, 2.966, 1577.344], [93, 2.59, 18849.23], [72, 1.14, 529.69], [68, 1.87, 398.15], [67, 4.41, 5507.55],
  [59, 2.89, 5223.69], [56, 2.17, 155.42], [45, 0.4, 796.3], [36, 0.47, 775.52], [29, 2.65, 7.11], [21, 5.34, 0.98],
  [19, 1.85, 5486.78], [19, 4.97, 213.3], [17, 2.99, 6275.96], [16, 0.03, 2544.31], [16, 1.43, 2146.17], [15, 1.21, 10977.08],
  [12, 2.83, 1748.02], [12, 3.26, 5088.63], [12, 5.27, 1194.45], [12, 2.08, 4694], [11, 0.77, 553.57], [10, 1.3, 6286.6],
  [10, 4.24, 1349.87], [9, 2.7, 242.73], [9, 5.64, 951.72], [8, 5.3, 2352.87], [6, 2.65, 9437.76], [6, 4.67, 4690.48]];
const L2 = [[52919, 0, 0], [8720, 1.0721, 6283.0758], [309, 0.867, 12566.152], [27, 0.05, 3.52], [16, 5.19, 26.3], [16, 3.68, 155.42],
  [10, 0.76, 18849.23], [9, 2.06, 77713.77], [7, 0.83, 775.52], [5, 4.66, 1577.34], [4, 1.03, 7.11], [4, 3.44, 5573.14],
  [3, 5.14, 796.3], [3, 6.05, 5507.55], [3, 1.19, 242.73], [3, 6.12, 529.69], [3, 0.31, 398.15], [3, 2.28, 553.57], [2, 4.38, 5223.69], [2, 3.75, 0.98]];
const L3 = [[289, 5.844, 6283.076], [35, 0, 0], [17, 5.49, 12566.15], [3, 5.2, 155.42], [1, 4.72, 3.52], [1, 5.3, 18849.23], [1, 5.97, 242.73]];
const L4 = [[114, 3.142, 0], [8, 4.13, 6283.08], [1, 3.84, 12566.15]];
const L5 = [[1, 3.14, 0]];
const series = (rows: number[][], tau: number) => rows.reduce((s, [a, b, c]) => s + a * Math.cos(b + c * tau), 0);

/** Apparent geocentric ecliptic longitude of the Sun (deg): VSOP87 (truncated) + FK5 + nutation + aberration (~1″). */
export function sunLongitude(msUtc: number): number {
  const jde = msUtc / DAY + 2440587.5 + DELTA_T_S / 86400, tau = (jde - 2451545.0) / 365250, T = tau * 10;
  const L = (series(L0, tau) + series(L1, tau) * tau + series(L2, tau) * tau ** 2 + series(L3, tau) * tau ** 3 + series(L4, tau) * tau ** 4 + series(L5, tau) * tau ** 5) / 1e8;
  const om = 125.04452 - 1934.136261 * T, Ls = 280.4665 + 36000.7698 * T, Lm = 218.3165 + 481267.8813 * T;
  const dpsi = -17.2 * sin(om) - 1.32 * sin(2 * Ls) - 0.23 * sin(2 * Lm) + 0.21 * sin(2 * om);            // arcsec
  const M = 357.52911 + 35999.05029 * T, R = 1.000001018 * (1 - 0.016708634 ** 2) / (1 + 0.016708634 * Math.cos((M + 1.9146 * sin(M)) * D2R));
  return mod((L / D2R) + 180 + (-0.09033 + dpsi - 20.4898 / R) / 3600, 360);
}

/** Instant (ms UTC) when the Sun's apparent longitude reaches `lam` (deg), searching near `guessMs`. */
export function sunAtLongitude(lam: number, guessMs: number): number {
  let t = guessMs;
  for (let i = 0; i < 8; i++) {
    const d = mod(lam - sunLongitude(t) + 180, 360) - 180;
    t += (d / 0.98564736) * DAY;
    if (Math.abs(d) < 1e-7) break;
  }
  return t;
}

/** 24 solar terms, index k ↔ longitude 15k°: 0 = 春分. Even k are the principal terms (中气). */
export const TERMS = ['春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑', '白露',
  '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒', '立春', '雨水', '惊蛰'];

/** The term in effect at `ms` and the next one: { k, name, at } with instants in ms UTC. */
export function solarTermAt(ms: number) {
  const k = Math.floor(sunLongitude(ms) / 15);
  const at = sunAtLongitude(k * 15, ms - 7 * DAY), nk = (k + 1) % 24, next = sunAtLongitude(nk * 15, ms + 8 * DAY);
  return { k, name: TERMS[k], at, next: { k: nk, name: TERMS[nk], at: next } };
}

/** True new moon number k (k = 0 ≈ 2000 Jan 6), Meeus ch. 49; returns ms UTC. */
export function newMoon(k: number): number {
  const T = k / 1236.85;
  let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T - 0.00000015 * T ** 3 + 0.00000000073 * T ** 4;
  const E = 1 - 0.002516 * T - 0.0000074 * T * T;
  const M = 2.5534 + 29.1053567 * k - 0.0000014 * T * T - 0.00000011 * T ** 3;
  const Mp = 201.5643 + 385.81693528 * k + 0.0107582 * T * T + 0.00001238 * T ** 3 - 0.000000058 * T ** 4;
  const F = 160.7108 + 390.67050284 * k - 0.0016118 * T * T - 0.00000227 * T ** 3 + 0.000000011 * T ** 4;
  const Om = 124.7746 - 1.56375588 * k + 0.0020672 * T * T + 0.00000215 * T ** 3;
  jde += -0.4072 * sin(Mp) + 0.17241 * E * sin(M) + 0.01608 * sin(2 * Mp) + 0.01039 * sin(2 * F) + 0.00739 * E * sin(Mp - M)
    - 0.00514 * E * sin(Mp + M) + 0.00208 * E * E * sin(2 * M) - 0.00111 * sin(Mp - 2 * F) - 0.00057 * sin(Mp + 2 * F)
    + 0.00056 * E * sin(2 * Mp + M) - 0.00042 * sin(3 * Mp) + 0.00042 * E * sin(M + 2 * F) + 0.00038 * E * sin(M - 2 * F)
    - 0.00024 * E * sin(2 * Mp - M) - 0.00017 * sin(Om) - 0.00007 * sin(Mp + 2 * M) + 0.00004 * sin(2 * Mp - 2 * F)
    + 0.00004 * sin(3 * M) + 0.00003 * sin(Mp + M - 2 * F) + 0.00003 * sin(2 * Mp + 2 * F) - 0.00003 * sin(Mp + M + 2 * F)
    + 0.00003 * sin(Mp - M + 2 * F) - 0.00002 * sin(Mp - M - 2 * F) - 0.00002 * sin(3 * Mp + M) + 0.00002 * sin(4 * Mp);
  const A = [
    [299.77, 0.107408, -0.009173, 0.000325], [251.88, 0.016321, 0, 0.000165], [251.83, 26.651886, 0, 0.000164],
    [349.42, 36.412478, 0, 0.000126], [84.66, 18.206239, 0, 0.00011], [141.74, 53.303771, 0, 0.000062],
    [207.14, 2.453732, 0, 0.00006], [154.84, 7.30686, 0, 0.000056], [34.52, 27.261239, 0, 0.000047],
    [207.19, 0.121824, 0, 0.000042], [291.34, 1.844379, 0, 0.00004], [161.72, 24.198154, 0, 0.000037],
    [239.56, 25.513099, 0, 0.000035], [331.55, 3.592518, 0, 0.000023],
  ];
  for (const [a, b, c, amp] of A) jde += amp * sin(a + b * k + c * T * T);
  return (jde - 2440587.5) * DAY - DELTA_T_S * 1000;
}

/** k of the last new moon at or before `ms`. */
export function newMoonK(ms: number): number {
  let k = Math.floor((ms / DAY + 2440587.5 - 2451550.09766) / 29.530588861) + 1;
  while (newMoon(k) > ms) k--;
  while (newMoon(k + 1) <= ms) k++;
  return k;
}

export interface LunarDate { year: number; month: number; leap: boolean; day: number; monthStartDay: number }

const cycleCache = new Map<number, { starts: number[]; months: Array<{ n: number; leap: boolean }> }>();

/** The months from the month containing the winter solstice of year y to the one containing that of y+1. */
function cycle(y: number) {
  const hit = cycleCache.get(y); if (hit) return hit;
  const ws = (yy: number) => sunAtLongitude(270, Date.UTC(yy, 11, 21));
  const m11 = (yy: number) => newMoonK(cstDayStart(cstDay(ws(yy))) + DAY - 1);   // new moon on or before the solstice day (CST)
  const k0 = m11(y), k1 = m11(y + 1);
  const starts: number[] = []; for (let k = k0; k <= k1; k++) starts.push(cstDay(newMoon(k)));
  const n = k1 - k0;                                                       // 12 or 13 lunations
  // principal terms (中气) by CST day, over the cycle
  const zq: number[] = []; for (let j = 0; j < 14; j++) zq.push(cstDay(sunAtLongitude(mod(270 + 30 * j, 360), ws(y) + j * 30.44 * DAY)));
  const hasZq = (i: number) => zq.some(d => d >= starts[i] && d < starts[i + 1]);
  let leapAt = -1;
  if (n === 13) for (let i = 1; i < n; i++) if (!hasZq(i)) { leapAt = i; break; }
  const months: Array<{ n: number; leap: boolean }> = [];
  let num = 11;
  for (let i = 0; i < n; i++) {
    if (i === leapAt) months.push({ n: months[i - 1].n, leap: true });
    else { months.push({ n: num, leap: false }); num = num % 12 + 1; }
  }
  const out = { starts, months }; cycleCache.set(y, out); return out;
}

/** Chinese lunisolar date of the CST day containing `ms`. `year` is the Gregorian year in which that lunar year began. */
export function lunarDate(ms: number): LunarDate {
  const day = cstDay(ms), y = new Date(ms + CST).getUTCFullYear();
  for (const yy of [y, y - 1]) {
    const c = cycle(yy);
    if (day < c.starts[0] || day >= c.starts[c.starts.length - 1]) continue;
    let i = 0; while (day >= c.starts[i + 1]) i++;
    const m = c.months[i], firstYear = c.months.findIndex(x => x.n === 1 && !x.leap);
    return { year: firstYear >= 0 && i >= firstYear ? yy + 1 : yy, month: m.n, leap: m.leap, day: day - c.starts[i] + 1, monthStartDay: c.starts[i] };
  }
  throw new Error(`lunarDate: no cycle contains ${new Date(ms).toISOString()}`);
}

const STEM = '甲乙丙丁戊己庚辛壬癸', BRANCH = '子丑寅卯辰巳午未申酉戌亥';
const NUM = '〇一二三四五六七八九十';
export const ganzhiYear = (y: number) => STEM[mod(y - 4, 10)] + BRANCH[mod(y - 4, 12)];
export const monthName = (n: number, leap = false) => (leap ? '闰' : '') + (n === 1 ? '正' : n <= 10 ? NUM[n] : n === 11 ? '十一' : '十二') + '月';
export function dayName(d: number): string {
  if (d <= 10) return '初' + NUM[d];
  if (d < 20) return '十' + NUM[d - 10];
  if (d === 20) return '二十';
  if (d < 30) return '廿' + NUM[d - 20];
  return '三十';
}
/** 时辰 of a CST minute-of-day: 子 = 23:00–01:00. */
export const shichen = (minute: number) => BRANCH[Math.floor(mod(minute + 60, 1440) / 120)];
/** e.g. 丙午年八月廿一 */
export const lunarText = (l: LunarDate) => `${ganzhiYear(l.year)}年${monthName(l.month, l.leap)}${dayName(l.day)}`;
