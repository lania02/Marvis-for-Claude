// Outer screen (仪) geometry, as fractions of the canvas. The drum is a cylinder whose axis is the celestial
// polar axis, seen from the front (sky orientation: north up, east left). Its face covers hour angle ±90°,
// so the two limbs are exactly the east and west horizons for an observer on the equator.
//   x = xc + R·sin(HA),  HA = LST − u   (u = right ascension on the rotating globe)
//   y = yEq − v·ky                      (v = declination on the globe; the star field is v ∈ [−45°, 45°])
export const INS = {
  x0: 0.18, x1: 0.985,          // limbs: HA = −90° (east horizon) … +90° (west horizon)
  fieldTop: 0.086, fieldBot: 0.8, // v = +45° … −45°
  vRimTop: 48.4, vRimBot: -59.6, rimHalf: 0.0048,   // bronze hoops at the drum's ends (half-width, fraction of H)
  band: { top: -46, mid: -52.2, bot: -58.4 },         // RA scale (360°) above mid, lodge band (古度) below
  meridianHalf: 0.0034, equatorHalf: 0.0021,          // bronze rings (fraction of W / H)
  strip: { x0: 0.017, x1: 0.158, y0: 0.03, y1: 0.968 }, // mounted paper strip (题跋条) incl. silk borders
} as const;

export interface DrumGeom { W: number; H: number; xc: number; R: number; yEq: number; ky: number }

export function drumGeom(W: number, H: number): DrumGeom {
  const R = ((INS.x1 - INS.x0) / 2) * W, ky = ((INS.fieldBot - INS.fieldTop) / 90) * H;
  return { W, H, xc: INS.x0 * W + R, R, yEq: INS.fieldTop * H + 45 * ky, ky };
}

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const wrap180 = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;

/** Globe point (u = RA, v = Dec) → screen px; `front` is cos(HA) (≤ 0 means behind the drum). */
export function project(g: DrumGeom, lst: number, u: number, v: number) {
  const ha = wrap180(lst - u) * D2R;
  return { x: g.xc + g.R * Math.sin(ha), y: g.yEq - v * g.ky, front: Math.cos(ha) };
}

/** Screen px → hour angle / declination on the drum (null outside the face). */
export function unproject(g: DrumGeom, x: number, y: number): { ha: number; dec: number } | null {
  const s = (x - g.xc) / g.R;
  if (Math.abs(s) > 1) return null;
  return { ha: Math.asin(s) * R2D, dec: (g.yEq - y) / g.ky };
}

/** Screen x of a fixed hour angle (the GEO chain, the meridian). */
export const haX = (g: DrumGeom, ha: number) => g.xc + g.R * Math.sin(ha * D2R);
