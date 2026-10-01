// Night layer and window-glass details, drawn in the 2D overlay behind the instruments.
// Everything celestial is projected through the window camera from real positions: stars, the Moon,
// the GEO station chain (the east–west great circle through the zenith, seen from the equator) with
// Earth's shadow gap in eclipse season, and shower meteors on their peak nights. Stars and stations come from
// the same catalogue and geometry as the instrument (外屏), so the two screens show one sky.
import { Sky, wrap180 } from '../astro/ephemeris';
import { SHOWERS } from '../astro/stars';
import { catalogAt } from '../astro/catalog';
import { geoStations } from '../astro/geo';
import { WindowCamera, CAM } from './camera';
import { C, css } from './palette';
import { ROOF } from './roof';

const D2R = Math.PI / 180;

/** World direction (window frame) of a body at hour angle ha and declination dec, latitude 0. */
export function dirHaDec(haDeg: number, decDeg: number): [number, number, number] {
  const H = haDeg * D2R, d = decDeg * D2R;
  const east = -Math.cos(d) * Math.sin(H), north = Math.sin(d), up = Math.cos(d) * Math.cos(H);
  const az = Math.atan2(east, north), el = Math.atan2(up, Math.hypot(east, north)), a = az - CAM.az * D2R;
  return [Math.sin(a) * Math.cos(el), Math.sin(el), -Math.cos(a) * Math.cos(el)];
}

export interface NightState { t: number; night: number; flood: number; minute: number; month: number; day: number; climb: { h: number; passing: number } | null; lampGlow: number }

const setup = (cam: WindowCamera) => {
  const W = cam.w, H = cam.h, skyX0 = 0, ridge = ROOF.ridgeY * H;
  return { W, H, skyX0, ridge, u: Math.max(1, W / 1800), inSky: (x: number, y: number) => x > skyX0 && x < W && y > 0 && y < ridge, far: (d: number[]) => cam.project(d[0] * 1e4, d[1] * 1e4, d[2] * 1e4) };
};

/** Celestial layer (stars, GEO chain, Moon): changes slowly — rendered offscreen and uploaded every ~2 s. */
export function drawCelestial(g: CanvasRenderingContext2D, cam: WindowCamera, sky: Sky, night: number) {
  const { W, H, inSky, far, u } = setup(cam); const s = { night, t: 0 };
  g.clearRect(0, 0, W, H);
  if (s.night > 0.05) {
    // stars (BSC5, precessed to the date) down to V 4.6; twinkle kept tiny
    for (const st of catalogAt(sky.n * 86400000 + 946728000000).stars) {
      if (st.v > 4.6) continue;
      const dir = dirHaDec(wrap180(sky.lst - st.ra), st.dec); if (dir[1] < 0.05) continue;
      const p = far(dir); if (p.w <= 0 || !inSky(p.x, p.y)) continue;
      const r = Math.max(0.6, 2.3 - 0.45 * st.v) * u, a = s.night * Math.min(1, 0.45 + 0.35 * (2.5 - st.v)) * (0.96 + 0.04 * Math.sin(s.t * 2.3 + st.ra));
      if (st.v < 1) { const R = r * 4, rg = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, R); rg.addColorStop(0, css(C.moon, 0.25 * a)); rg.addColorStop(1, css(C.moon, 0)); g.fillStyle = rg; g.fillRect(p.x - R, p.y - R, 2 * R, 2 * R); }
      g.fillStyle = css(C.moon, a); g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.fill();
    }
    // GEO station chain along the celestial equator (one station per 3° of longitude, topocentric); eclipsed ones go dark
    for (const st of geoStations(sky)) {
      const dir = dirHaDec(st.ha, 0), p = far(dir); if (p.w <= 0 || !inSky(p.x, p.y)) continue;
      const big = st.dlon % 30 === 0;
      g.fillStyle = css(C.moon, (0.06 + ((big ? 0.75 : 0.5) - 0.06) * st.lit) * s.night);
      g.beginPath(); g.arc(p.x, p.y, (big ? 1.3 : 0.8) * u, 0, Math.PI * 2); g.fill();
    }
  }
  // the Moon, when it stands inside the window
  const md = dirHaDec(sky.moonHA, sky.moon.dec);
  if (md[1] > 0.05) {
    const p = far(md);
    if (p.w > 0 && inSky(p.x, p.y)) {
      const r = 0.009 * W, k = sky.illum, lit = C.moon, dark = [0.1, 0.13, 0.17];
      const sunSide = Math.sign(wrap180(sky.sunHA - sky.moonHA)) || 1;
      const glow = g.createRadialGradient(p.x, p.y, r, p.x, p.y, r * 6); glow.addColorStop(0, css(C.moon, 0.18 * k * s.night)); glow.addColorStop(1, css(C.moon, 0));
      g.fillStyle = glow; g.fillRect(p.x - r * 6, p.y - r * 6, r * 12, r * 12);
      g.save(); g.translate(p.x, p.y); g.scale(sunSide, 1);
      g.fillStyle = css([0.22, 0.26, 0.3], 0.9); g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();   // earthshine on the dark limb
      g.fillStyle = css(lit); g.beginPath(); g.arc(0, 0, r, -Math.PI / 2, Math.PI / 2); g.fill();
      g.fillStyle = css(k > 0.5 ? lit : dark, k > 0.5 ? 1 : 0.9); g.beginPath(); g.ellipse(0, 0, r * Math.abs(1 - 2 * k), r, 0, 0, Math.PI * 2); g.fill();
      g.restore();
    }
  }
}

/** Air layer (floodlight, climber, meteors, glass): animated every frame on the top overlay. */
export function drawAir(g: CanvasRenderingContext2D, cam: WindowCamera, sky: Sky, s: NightState) {
  const { W, H, skyX0, ridge, far, u } = setup(cam);
  if (s.night > 0.05) {
    // meteors on shower peak nights: rare, slow, from the real radiant
    const sh = SHOWERS.find(x => x.month === s.month && x.days.includes(s.day));
    if (sh) {
      const slot = Math.floor(s.t / 1800), phase = (s.t % 1800) / 1800, seed = Math.sin(slot * 91.7) * 43758.5, r1 = seed - Math.floor(seed);
      const at = r1 * 0.9, life = 0.6 / 1800;
      if (phase > at && phase < at + life) {
        const k = (phase - at) / life, rad = far(dirHaDec(wrap180(sky.lst - sh.ra), sh.dec));
        const start = { x: skyX0 + (0.1 + 0.8 * r1) * (W - skyX0), y: 0.1 * H + 0.3 * H * ((r1 * 7) % 1) };
        const dx = start.x - rad.x, dy = start.y - rad.y, L = Math.hypot(dx, dy) || 1, len = 0.08 * W;
        const x1 = start.x + (dx / L) * len * k, y1 = start.y + (dy / L) * len * k;
        const lg = g.createLinearGradient(start.x, start.y, x1, y1); lg.addColorStop(0, css(C.moon, 0)); lg.addColorStop(1, css(C.moon, 0.7 * s.night * (1 - k)));
        g.strokeStyle = lg; g.lineWidth = 1.2 * u; g.beginPath(); g.moveTo(start.x, start.y); g.lineTo(x1, y1); g.stroke();
      }
    }
  }
  // tether floodlight: warm light climbing the lower tether and a faint cone of lit air
  const ax = CAM.tetherX * W, ay = (ROOF.ridgeY - 0.026) * H;
  if (s.flood > 0.01) {
    g.save(); g.globalCompositeOperation = 'lighter';
    const cone = g.createRadialGradient(ax, ay, 0, ax, ay, 0.35 * H); cone.addColorStop(0, css(C.warm, 0.1 * s.flood)); cone.addColorStop(1, css(C.warm, 0));
    g.fillStyle = cone; g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax - 0.05 * W, ay - 0.35 * H); g.lineTo(ax + 0.05 * W, ay - 0.35 * H); g.closePath(); g.fill();
    const lg = g.createLinearGradient(0, ay, 0, ay - 0.42 * H); lg.addColorStop(0, css(C.warm, 0.85 * s.flood)); lg.addColorStop(1, css(C.warm, 0));
    g.strokeStyle = lg; g.lineWidth = Math.max(1.5, W / 1400); g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax, ay - 0.42 * H); g.stroke();
    g.restore();
  }
  // climber: a small capsule on the rails by day, a slowly rising warm star by night
  if (s.climb) {
    const p = cam.project(0, s.climb.h, -CAM.anchorDist);
    if (p.y > -0.02 * H && p.y < ay) {
      const w = 0.0042 * W, hh = 0.011 * H;
      if (s.night > 0.3) { const R = 0.012 * W, rg = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, R); rg.addColorStop(0, css(C.warm, 0.85 * s.night)); rg.addColorStop(1, css(C.warm, 0)); g.fillStyle = rg; g.fillRect(p.x - R, p.y - R, 2 * R, 2 * R); }
      g.fillStyle = css([0.16, 0.2, 0.22]); g.beginPath(); g.roundRect(p.x - w / 2, p.y - hh / 2, w, hh, w * 0.35); g.fill();
      g.strokeStyle = css(C.bronze, 0.8); g.lineWidth = Math.max(0.8, W / 2600); g.stroke();
      g.fillStyle = css(C.warm, 0.5 + 0.5 * s.night); g.fillRect(p.x - w * 0.18, p.y - hh * 0.3, w * 0.36, hh * 0.18);
    }
    if (s.climb.passing > 0.01) {                 // the collar's iris opens as the climber passes
      const c = cam.project(0, 195, -CAM.anchorDist), r = 0.012 * W;
      g.strokeStyle = css(C.warm, 0.8 * s.climb.passing); g.lineWidth = Math.max(1, W / 1600);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + s.climb.passing; g.beginPath(); g.moveTo(c.x + Math.cos(a) * r * 0.3, c.y + Math.sin(a) * r * 0.2); g.lineTo(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r * 0.7); g.stroke(); }
    }
  }
  // window glass: faint reflection gradient; at night a trace of the watch-room lamp
  const gl = g.createLinearGradient(0, 0, W, H); gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.55, 'rgba(255,255,255,0.012)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gl; g.fillRect(skyX0, 0, W - skyX0, ridge);
  if (s.lampGlow > 0.01) { const x = 0.4 * W, y = 0.7 * H, R = 0.07 * W, rg = g.createRadialGradient(x, y, 0, x, y, R); rg.addColorStop(0, css(C.warm, 0.015 * s.lampGlow)); rg.addColorStop(1, css(C.warm, 0)); g.fillStyle = rg; g.fillRect(x - R, y - R, 2 * R, 2 * R); }
}
