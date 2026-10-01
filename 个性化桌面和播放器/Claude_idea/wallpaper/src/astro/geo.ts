// The geostationary station chain as seen from the anchor station (0°, 104°E): one station every 3° of longitude.
// Geometry is done in 3D (Earth-centred frame co-rotating with the ground: x toward the local meridian/zenith,
// y east, z north). From the equator every GEO station lies exactly on the celestial equator, but GEO is only
// 6.6 Earth radii out, so a station Δλ east appears at a topocentric hour angle larger than Δλ, and the horizon
// cuts the chain at |Δλ| = 81.3°. Eclipses use Earth's umbra/penumbra cone, not the angular 8.69° approximation.
import { Sky, STATION } from './ephemeris';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const R_EARTH = 6371, R_EQ = 6378.137, R_GEO = 42164, H_GEO = R_GEO - R_EQ;   // km (H_GEO ≈ 35 786)
const TAN_U = (696000 - R_EARTH) / 149597870.7, TAN_P = (696000 + R_EARTH) / 149597870.7;
export const GEO_STEP = 3;

export interface GeoStation { dlon: number; lon: number; ha: number; lit: number }

/** Unit vector toward the Sun in the ground frame. */
export function sunVector(sky: Sky): [number, number, number] {
  const d = sky.sun.dec * D2R, h = sky.sunHA * D2R;
  return [Math.cos(d) * Math.cos(h), -Math.cos(d) * Math.sin(h), Math.sin(d)];
}

/** Fraction of the solar disc visible from point P (km, ground frame): 1 sunlit, 0 in the umbra, linear across the penumbra. */
export function illumination(P: number[], S: number[]): number {
  const s = P[0] * S[0] + P[1] * S[1] + P[2] * S[2];
  if (s >= 0) return 1;
  const d = Math.hypot(P[0] - s * S[0], P[1] - s * S[1], P[2] - s * S[2]);
  const ru = R_EARTH + s * TAN_U, rp = R_EARTH - s * TAN_P;              // s < 0: umbra narrows, penumbra widens behind Earth
  return Math.max(0, Math.min(1, (d - ru) / (rp - ru)));
}

/** Topocentric hour angle (deg, west positive) of a GEO station Δλ degrees east of the anchor. */
export function stationHA(dlon: number): number {
  const x = R_GEO * Math.cos(dlon * D2R) - R_EQ, y = R_GEO * Math.sin(dlon * D2R);
  return -Math.atan2(y, x) * R2D;
}

/** All stations above the horizon, east to west. */
export function geoStations(sky: Sky): GeoStation[] {
  const S = sunVector(sky), out: GeoStation[] = [];
  for (let k = -27; k <= 27; k++) {
    const dlon = -k * GEO_STEP;                                            // k < 0 → east of the anchor → negative HA
    const c = Math.cos(dlon * D2R); if (c <= R_EQ / R_GEO) continue;
    const P = [R_GEO * c, R_GEO * Math.sin(dlon * D2R), 0];
    out.push({ dlon, lon: STATION.lon + dlon, ha: stationHA(dlon), lit: illumination(P, S) });
  }
  return out;
}

/** Illumination of the zenith station (the tether's top). */
export const zenithLit = (sky: Sky) => illumination([R_GEO, 0, 0], sunVector(sky));

/**
 * The zenith station's eclipse nearest `ms` (within ±14 h), as { enter, exit } instants when half the Sun is hidden,
 * or null outside eclipse season. `skyAt` is injected to keep this module free of a clock.
 */
export function zenithEclipse(ms: number, skyAt: (ms: number) => Sky): { enter: number; exit: number; mid: number } | null {
  const f = (t: number) => zenithLit(skyAt(t)) - 0.5;
  let best = -1, bv = Infinity;
  for (let t = ms - 14 * 3600e3; t <= ms + 14 * 3600e3; t += 5 * 60e3) { const v = f(t); if (v < bv) { bv = v; best = t; } }
  if (bv >= 0) return null;
  const edge = (a: number, b: number) => { for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if ((f(m) < 0) === (f(b) < 0)) b = m; else a = m; } return (a + b) / 2; };
  let a = best; while (f(a) < 0) a -= 5 * 60e3;
  let b = best; while (f(b) < 0) b += 5 * 60e3;
  const enter = edge(a, best), exit = edge(b, best);
  return { enter, exit, mid: (enter + exit) / 2 };
}

/**
 * Where on the sky (topocentric direction, ground frame unit vector) a GEO-distance object would be in shadow:
 * returns its illumination. Used to draw the shadow region on the instrument exactly as the stations see it.
 */
export function geoShadowAlong(dir: number[], S: number[]): number {
  // ray from the observer O = (R_EQ,0,0) to the GEO sphere |P| = R_GEO
  const b = R_EQ * dir[0], c = R_EQ * R_EQ - R_GEO * R_GEO, t = -b + Math.sqrt(b * b - c);
  return illumination([R_EQ + t * dir[0], t * dir[1], t * dir[2]], S);
}
