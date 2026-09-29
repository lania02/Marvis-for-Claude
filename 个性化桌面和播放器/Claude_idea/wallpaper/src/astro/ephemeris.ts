// Low-precision sun/moon ephemeris for the anchor station (0°, 104°E).
// Sun: Meeus low-precision (~0.01°). Moon: principal terms only (~1°), refined in P5.
export const STATION = { lat: 0, lon: 104 } as const;
const J2000 = 2451545.0;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const mod = (x: number, m: number) => ((x % m) + m) % m;
export const wrap180 = (x: number) => mod(x + 180, 360) - 180;

export const daysSinceJ2000 = (msUtc: number) => msUtc / 86400000 + 2440587.5 - J2000;

export interface Equatorial { ra: number; dec: number; lam: number }

export function sunEq(n: number): Equatorial {
  const L = 280.46 + 0.9856474 * n;
  const g = (357.528 + 0.9856003 * n) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 4e-7 * n) * D2R;
  return {
    ra: mod(Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) * R2D, 360),
    dec: Math.asin(Math.sin(eps) * Math.sin(lam)) * R2D,
    lam: mod(lam * R2D, 360),
  };
}

export function moonEq(n: number): Equatorial & { bet: number } {
  const L = 218.316 + 13.176396 * n;
  const M = (134.963 + 13.064993 * n) * D2R;
  const F = (93.272 + 13.22935 * n) * D2R;
  const lam = (L + 6.289 * Math.sin(M)) * D2R, bet = 5.128 * Math.sin(F) * D2R, eps = 23.439 * D2R;
  const ra = Math.atan2(Math.sin(lam) * Math.cos(eps) - Math.tan(bet) * Math.sin(eps), Math.cos(lam));
  const dec = Math.asin(Math.sin(bet) * Math.cos(eps) + Math.cos(bet) * Math.sin(eps) * Math.sin(lam));
  return { ra: mod(ra * R2D, 360), dec: dec * R2D, lam: mod(lam * R2D, 360), bet: bet * R2D };
}

/** Local sidereal time in degrees. */
export const lstDeg = (n: number, lon = STATION.lon) => mod(280.46061837 + 360.98564736629 * n + lon, 360);

/** Altitude (deg) of a body at hour angle `ha` for latitude `lat`. */
export function altitude(dec: number, ha: number, lat = STATION.lat): number {
  const s = Math.sin(lat * D2R) * Math.sin(dec * D2R) + Math.cos(lat * D2R) * Math.cos(dec * D2R) * Math.cos(ha * D2R);
  return Math.asin(s) * R2D;
}

export interface Sky {
  n: number; lst: number;
  sun: Equatorial; moon: Equatorial & { bet: number };
  sunHA: number; moonHA: number; sunAlt: number; moonAlt: number;
  illum: number; waxing: boolean;
}

export function skyAt(msUtc: number): Sky {
  const n = daysSinceJ2000(msUtc);
  const sun = sunEq(n), moon = moonEq(n), lst = lstDeg(n);
  const sunHA = wrap180(lst - sun.ra), moonHA = wrap180(lst - moon.ra);
  const el = Math.acos(Math.cos(moon.bet * D2R) * Math.cos((moon.lam - sun.lam) * D2R));
  return {
    n, lst, sun, moon, sunHA, moonHA,
    sunAlt: altitude(sun.dec, sunHA), moonAlt: altitude(moon.dec, moonHA),
    illum: (1 - Math.cos(el)) / 2, waxing: mod(moon.lam - sun.lam, 360) < 180,
  };
}

/** Height (m) above which the tether is still sunlit; ~0.57° refraction folded in. */
export function terminatorHeight(sunAlt: number): number {
  const dep = -sunAlt - 0.57;
  return dep <= 0 ? 0 : 6371000 * (1 / Math.cos(dep * D2R) - 1);
}

export const GEO_SHADOW_DEG = Math.asin(6371 / 42164) * R2D; // 8.69°

/** Is the GEO station at hour angle `ha` (deg) inside Earth's shadow? Cylindrical shadow approximation. */
export function geoShadowed(ha: number, sky: Sky): boolean {
  const raA = sky.sun.ra + 180, decA = -sky.sun.dec, raSt = sky.lst - ha;
  const c = Math.cos(decA * D2R) * Math.cos((raSt - raA) * D2R);
  return Math.acos(Math.max(-1, Math.min(1, c))) * R2D < GEO_SHADOW_DEG;
}

/** Find the time (ms) in [a, b] where sun altitude crosses `h` going downward. */
export function findSunset(aMs: number, bMs: number, h = -0.833): number {
  let a = aMs, b = bMs;
  for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (skyAt(m).sunAlt > h) a = m; else b = m; }
  return (a + b) / 2;
}
