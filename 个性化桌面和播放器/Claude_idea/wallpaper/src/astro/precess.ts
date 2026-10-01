// Proper motion + rigorous precession from J2000.0 to the date (Meeus, Astronomical Algorithms, ch. 21).
// Over 2000–2050 precession alone moves stars by up to ~0.7°, so the instrument never shows raw J2000 positions.
const D2R = Math.PI / 180, R2D = 180 / Math.PI, AS = 1 / 3600;
const mod = (x: number, m: number) => ((x % m) + m) % m;

/** Precession angles ζ, z, θ (degrees) from J2000 to Julian date `jd`. */
function angles(jd: number) {
  const t = (jd - 2451545.0) / 36525;
  return {
    zeta: (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) * AS,
    z: (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) * AS,
    theta: (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) * AS,
  };
}

/**
 * J2000 position with proper motion → mean position of date.
 * pmra is μα·cos δ in arcsec/yr (as in the BSC5 and Hipparcos), pmde in arcsec/yr.
 */
export function precessJ2000(ra: number, dec: number, pmra: number, pmde: number, jd: number): { ra: number; dec: number } {
  const yrs = (jd - 2451545.0) / 365.25;
  const d0 = dec + pmde * yrs * AS, a0 = ra + (pmra * yrs * AS) / Math.cos(dec * D2R);
  const { zeta, z, theta } = angles(jd);
  const cd = Math.cos(d0 * D2R), sd = Math.sin(d0 * D2R), az = (a0 + zeta) * D2R, ct = Math.cos(theta * D2R), st = Math.sin(theta * D2R);
  const A = cd * Math.sin(az), B = ct * cd * Math.cos(az) - st * sd, C = st * cd * Math.cos(az) + ct * sd;
  return { ra: mod(Math.atan2(A, B) * R2D + z, 360), dec: Math.asin(Math.max(-1, Math.min(1, C))) * R2D };
}

export const jdOf = (msUtc: number) => msUtc / 86400000 + 2440587.5;
