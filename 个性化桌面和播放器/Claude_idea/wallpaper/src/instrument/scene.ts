// The instrument (外屏「仪」): a porcelain celestial drum. Clock → sky → catalogue → drum (WebGL, redrawn only when
// the globe has turned ~0.012° or the light changed) → 2D overlay (scales, lodge names, the paper strip, tags).
// Everything is derived from the wall clock, so both screens show the same sky without talking to each other.
import { skyAt, Sky, findSunset, wrap180 } from '../astro/ephemeris';
import { catalogAt, Catalog, CatStar, ruSu, lodgeOf, GU } from '../astro/catalog';
import { geoStations, zenithLit, zenithEclipse, sunVector, R_GEO, R_EQ, GeoStation } from '../astro/geo';
import { lunarDate, lunarText, shichen, solarTermAt, cstDay, monthName, dayName } from '../astro/calendar';
import { deepNight, sstep } from '../core/state';
import { C, css, mix } from '../window/palette';
import { buildCrackle } from './crackle';
import { DrumRenderer, DrumUniforms } from './drum';
import { INS, drumGeom, project, haX, DrumGeom } from './layout';
import { Scroll, Seal, F_ZH } from './scroll';
import type { Clock } from '../window/scene';

const D2R = Math.PI / 180;
const F_LA = '"Crimson Pro","Georgia",serif', F_MONO = 'Consolas,"IBM Plex Mono",monospace';
const minuteCST = (ms: number) => (((ms / 60000 + 8 * 60) % 1440) + 1440) % 1440;
const hhmm = (ms: number) => { const m = minuteCST(ms); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`; };
const CN = '〇一二三四五六七八九';
const cnNum = (n: number): string => (n >= 100 ? CN[Math.floor(n / 100)] + '百' + (n % 100 === 0 ? '' : n % 100 < 10 ? '〇' + CN[n % 100] : cnNum(n % 100).replace(/^十/, '一十'))
  : n < 10 ? CN[n] : n < 20 ? '十' + (n % 10 ? CN[n % 10] : '') : CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : ''));

interface Tag { l1: string; l2: string; x: number; y: number; t0: number; dur: number; la: boolean }

export class InstrumentScene {
  private drum: DrumRenderer; private scroll = new Scroll(); private litStrip = document.createElement('canvas');
  private cat: Catalog; private catDay = -1; private starKey = '';
  private g: DrumGeom = drumGeom(1, 1);
  private drawnLst = -999; private drawnKey = ''; private overlayKey = ''; private t = 0;
  private tags: Tag[] = []; private seals: Seal[] = [];
  private eclipse: { enter: number; exit: number; mid: number } | null = null; private eclipseAt = -1e18;
  private geo: GeoStation[] = []; private sunsetMs = 0; private sunsetDay = -1;
  private toad = -1e9; private toadShown = false;                // 蟾影: full-moon easter egg (张衡《灵宪》)
  sky: Sky; paused = false; w = 1; h = 1; lastRenderMs = 0; drumRenders = 0;

  constructor(private gl: WebGL2RenderingContext, private overlay: CanvasRenderingContext2D, private clock: Clock) {
    this.drum = new DrumRenderer(gl);
    this.drum.setCrackle(buildCrackle().seg);
    this.sky = skyAt(clock.now());
    this.cat = catalogAt(clock.now());
    this.seals.push({ text: '新卷', style: 'zhu', t0: 0.6, note: `新卷 · ${hhmm(clock.now())} 启` });   // cold start: a fresh scroll
  }

  /** Frame rate the scheduler should use: animations need it, the turning globe does not. */
  get fps() { return this.tags.length || this.seals.some(s => this.t - s.t0 < 1) || this.t - this.toad < 6 ? 30 : 6; }

  resize(w: number, h: number) { this.w = w; this.h = h; this.g = drumGeom(w, h); this.drawnKey = ''; this.overlayKey = ''; this.starKey = ''; }
  /** Redraw everything on the next frame (e.g. once web fonts have loaded). */
  invalidate() { this.drawnKey = ''; this.overlayKey = ''; this.scroll.reset(); }

  update(dt: number) {
    this.t += dt;
    const now = this.clock.now();
    this.sky = skyAt(now);
    const day = cstDay(now);
    if (day !== this.catDay) { this.catDay = day; this.cat = catalogAt(now); this.starKey = ''; }
    if (Math.abs(now - this.eclipseAt) > 600e3 || (this.eclipse && now > this.eclipse.exit)) {
      this.eclipseAt = now;
      const a = zenithEclipse(now, skyAt), b = zenithEclipse(now + 12 * 3600e3, skyAt);
      this.eclipse = [a, b].filter((e): e is NonNullable<typeof e> => !!e && e.exit > now).sort((x, y) => x.enter - y.enter)[0] ?? null;
    }
    if (day !== this.sunsetDay) { this.sunsetDay = day; const d0 = day * 86400e3 - 8 * 3600e3; this.sunsetMs = findSunset(d0 + 16 * 3600e3, d0 + 21 * 3600e3); }
    this.geo = geoStations(this.sky);
    this.tags = this.tags.filter(t => this.t - t.t0 < t.dur);
  }

  /** Stamp a seal on the paper strip (music seals arrive in P6; the review page uses this too). */
  stamp(text: string, style: 'zhu' | 'bai' = 'zhu', note = '') { this.seals.push({ text, style, t0: this.t, note: note || `${text} · ${hhmm(this.clock.now())}` }); }

  private buildGeometry() {
    const g = this.g, unit = g.H / 1080, lodges = this.cat.lodges;
    // stars: gold inlay radius and night brightness by magnitude; determinative stars get a thin engraved ring
    const st = this.cat.stars.filter(s => Math.abs(s.dec) <= 45.6), data = new Float32Array(st.length * 6);
    st.forEach((s, i) => {
      const r = Math.min(3.0, Math.max(0.55, 2.5 - 0.4 * s.v)) * unit;
      data.set([s.ra, s.dec, r, Math.min(1, Math.max(0.14, 1.02 - 0.155 * s.v)), s.lodge ? r + 2.8 * unit : 0, s.v < 1.6 ? 1 : s.v < 2.6 ? 0.4 : 0], i * 6);
    });
    this.drum.setStars(data);
    // gold line work: ecliptic with the 24 solar-term ticks, lodge boundaries, the RA scale and the 古度 lodge band
    const seg: number[] = [], line = (u0: number, v0: number, u1: number, v1: number, w = 1) => {
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(u1 - u0), Math.abs(v1 - v0)) / 1.1));
      for (let k = 0; k < n; k++) seg.push(u0 + (u1 - u0) * k / n, v0 + (v1 - v0) * k / n, u0 + (u1 - u0) * (k + 1) / n, v0 + (v1 - v0) * (k + 1) / n, w, w, 2, 0);
    };
    const T = (this.sky.n) / 36525, eps = (23.4392911 - 0.0130042 * T) * D2R;
    const ecl = (lam: number) => { const l = lam * D2R; return [((Math.atan2(Math.cos(eps) * Math.sin(l), Math.cos(l)) / D2R) + 360) % 360, Math.asin(Math.sin(eps) * Math.sin(l)) / D2R]; };
    for (let lam = 0; lam < 360; lam++) { const [a0, d0] = ecl(lam), [a1, d1] = ecl(lam + 1); line(a0, d0, a0 + wrap180(a1 - a0), d1, 1.1); }
    for (let k = 0; k < 24; k++) {
      const [a, d] = ecl(k * 15), [a2, d2] = ecl(k * 15 + 0.5), du = wrap180(a2 - a) * 1.57, dv = d2 - d, l = Math.hypot(du, dv), L = k % 2 === 0 ? 1.25 : 0.8;
      line(a - (dv / l) * L / 1.57, d + (du / l) * L, a + (dv / l) * L / 1.57, d - (du / l) * L, 1.05);
    }
    for (const l of lodges) { line(l.ra, -45, l.ra, 45, 0.7); line(l.ra, INS.band.top, l.ra, INS.band.bot, 1.4); }
    for (const v of [INS.band.top, INS.band.mid, INS.band.bot]) for (let u = 0; u < 360; u += 1) line(u, v, u + 1, v, 1.05);
    for (let u = 0; u < 360; u++) { const L = u % 30 === 0 ? 3.3 : u % 5 === 0 ? 2.1 : 1.15; line(u, INS.band.top, u, INS.band.top - L, u % 30 === 0 ? 1.1 : 0.85); }
    for (const l of lodges) for (let k = 1; k < l.span * GU - 0.3; k++) line(l.ra + k / GU, INS.band.mid, l.ra + k / GU, INS.band.mid - (k % 5 === 0 ? 1.6 : 0.9), 0.8);
    this.drum.setGold(new Float32Array(seg));
  }

  private light(sky: Sky, night: number, dim: number) {
    const h = sky.sunAlt, dusk = (1 - sstep(3, 12, h)) * sstep(-5, -0.5, h);
    const sunI = sstep(-1.0, 5, h);
    const sunCol = mix([0.5, 0.49, 0.46], [0.62, 0.42, 0.24], dusk);
    const amb = mix(mix([0.6, 0.63, 0.66], [0.47, 0.5, 0.52], dusk), [0.09, 0.14, 0.18], night);
    return { sunI, sunCol, amb, lamp: 0.42 * night * (1 - 0.6 * dim) };
  }

  render() {
    if (this.paused || this.w < 2 || this.h < 2) return;                 // a 0×0 canvas during page load: nothing to draw yet
    const now = this.clock.now(), sky = this.sky, g = this.g, W = this.w, H = this.h;
    const night = 1 - sstep(-9, -2, sky.sunAlt), dim = deepNight(minuteCST(now));
    const sk = `${W}x${H}|${this.catDay}`;
    if (sk !== this.starKey) { this.starKey = sk; this.buildGeometry(); this.drawnKey = ''; }
    const toadOn = this.t - this.toad < 6;
    const lk = `${W}x${H}|${Math.round(night * 50)}|${Math.round(dim * 20)}|${toadOn}`;
    if (lk !== this.drawnKey || Math.abs(wrap180(sky.lst - this.drawnLst)) >= 0.012) {
      this.drawnKey = lk; this.drawnLst = sky.lst; this.drawDrum(sky, night, dim); this.overlayKey = '';
    }
    const ok = `${hhmm(now)}|${this.tags.length}`;
    if (ok !== this.overlayKey || this.tags.length || toadOn || this.seals.some(s => this.t - s.t0 < 1)) { this.overlayKey = ok; this.drawOverlay(now, sky, night, dim); }
  }

  private drawDrum(sky: Sky, night: number, dim: number) {
    const t0 = performance.now(), g = this.g, unit = g.H / 1080, L = this.light(sky, night, dim);
    const sp = project(g, sky.lst, sky.sun.ra, sky.sun.dec), mp = project(g, sky.lst, sky.moon.ra, sky.moon.dec);
    const semi = Math.asin(1737.4 / sky.moon.dist) / D2R;
    // centre of the GEO-distance shadow as the station sees it (for the dashed edge)
    const S = sunVector(sky), A = [-R_GEO * S[0] - R_EQ, -R_GEO * S[1], -R_GEO * S[2]], al = Math.hypot(A[0], A[1], A[2]);
    const sha = -Math.atan2(A[1] / al, A[0] / al) / D2R, sdec = Math.asin(A[2] / al) / D2R;
    const shp = { x: haX(g, sha), y: g.yEq - sdec * g.ky };
    const f: DrumUniforms = {
      lst: sky.lst, sunG: S, sunI: L.sunI, sunCol: L.sunCol, amb: L.amb, night, lamp: L.lamp, dim,
      glaze: [0.72, 0.765, 0.742], case: [0.66, 0.71, 0.69], crack: [0.5, 0.43, 0.33], gold: [0.64, 0.49, 0.24], bronze: C.bronze, patina: [0.36, 0.53, 0.46], moonW: C.moon, warm: C.warm,
      geo: this.geo.map(s => ({ ha: s.ha, lit: s.lit })), zenLit: zenithLit(sky),
      sun: { x: sp.x, y: sp.y, r: 7.5 * unit, vis: sp.front > 0.04 && Math.abs(sky.sun.dec) < 45 },
      moon: { x: mp.x, y: mp.y, r: Math.max(5.5 * unit, 2 * semi * g.R * D2R) * (this.t - this.toad < 6 ? 4 : 1), vis: mp.front > 0.04 && Math.abs(sky.moon.dec) < 45, cosi: 2 * sky.illum - 1, chi: sky.moonLimbPA * D2R, earthshine: 0.5 * (1 - sky.illum) },
      shadow: { x: shp.x, y: shp.y, on: night * (Math.cos(sha * D2R) > 0 ? 1 : 0) },
      lodges: this.cat.lodges.map(l => l.ra),
    };
    this.drum.draw(g, f);
    this.drumRenders++; this.lastRenderMs = performance.now() - t0;
  }

  private drawOverlay(now: number, sky: Sky, night: number, dim: number) {
    const o = this.overlay, g = this.g, W = this.w, H = this.h, unit = H / 1080;
    o.clearRect(0, 0, W, H);
    const txt = mix(C.ink, C.moon, night), L = this.light(sky, night, dim);
    // ---- the paper strip, lit like the case (the lamp sits just above it at night)
    const lunar = lunarDate(now), m = minuteCST(now);
    const toSunset = (now - this.sunsetMs) / 1000;
    const verse = toSunset > -240 && toSunset < 0 ? '祥云拂郁低映端门' : toSunset >= 0 && toSunset < 40 ? '仍有二鹤对止于鸱尾之端' : sky.sunAlt <= -8 ? '经时不散' : sky.sunAlt < 6 && sky.sunAlt > -8 ? '祥云拂郁低映端门' : '群鹤飞鸣于空中';
    this.scroll.render(W, H, { columns: [`${lunarText(lunar)} ${shichen(m)}时`, verse], seals: this.seals }, this.t);
    // light the strip like the case it hangs on; multiply, then clip back to the strip's own pixels
    const lit = [0, 1, 2].map(i => Math.min(1, L.amb[i] * 1.05 + L.sunCol[i] * L.sunI * 0.9 * Math.max(0, sunVectorZ(sky)) + [0.9, 0.7, 0.45][i] * L.lamp * 0.95));
    const ls = this.litStrip; if (ls.width !== W || ls.height !== H) { ls.width = W; ls.height = H; }
    const lg = ls.getContext('2d')!; lg.globalCompositeOperation = 'copy'; lg.drawImage(this.scroll.canvas, 0, 0);
    lg.globalCompositeOperation = 'multiply'; lg.fillStyle = css(lit); lg.fillRect(0, 0, W * INS.x0, H);
    lg.globalCompositeOperation = 'destination-in'; lg.drawImage(this.scroll.canvas, 0, 0);
    o.drawImage(ls, 0, 0);
    // ---- top line: title, 中星, sidereal time / eclipse status
    const fs = Math.max(11, 17 * unit), fm = Math.max(9, 12.5 * unit), yTop = 0.041 * H;
    o.fillStyle = css(txt, 0.86); o.textBaseline = 'alphabetic';
    const lodge = lodgeOf(sky.lst, this.cat.lodges), tw = sky.sunAlt < 0 && sky.sunAlt > -18;
    o.font = `600 ${fs}px ${F_ZH}`; o.textAlign = 'center';
    o.fillText(`${tw ? (sky.sunHA > 0 ? '昏' : '旦') : ''}中星 · ${lodge.zh}宿`, g.xc, yTop);
    o.font = `600 ${fs * 0.86}px ${F_ZH}`; o.textAlign = 'left'; o.fillStyle = css(txt, 0.62);
    o.fillText('浑象 · 可见半天球', INS.x0 * W, yTop);
    o.font = `${fm}px ${F_MONO}`; o.textAlign = 'right';
    const lh = sky.lst / 15;
    let status = `LST ${String(Math.floor(lh)).padStart(2, '0')}h${String(Math.floor((lh % 1) * 60)).padStart(2, '0')}m`;
    if (this.eclipse && this.eclipse.enter - now < 14 * 3600e3) status = (now < this.eclipse.enter ? `天顶站今夜入影 ${hhmm(this.eclipse.enter)}–${hhmm(this.eclipse.exit)}` : `天顶站影中 · ${hhmm(this.eclipse.exit)} 出影`) + '  ·  ' + status;
    o.fillText(status, INS.x1 * W, yTop);
    // ---- horizons
    o.font = `600 ${fs * 0.72}px ${F_ZH}`; o.fillStyle = css(txt, 0.5);
    const yh = g.yEq - (INS.band.top + 0.8) * g.ky;
    o.textAlign = 'left'; o.fillText('东地平', INS.x0 * W + 0.006 * W, yh); o.textAlign = 'right'; o.fillText('西地平', INS.x1 * W - 0.006 * W, yh);
    // ---- meridian ring labels: declination (left), 去极度 in 古度 (right)
    o.font = `${Math.max(8, 10 * unit)}px ${F_MONO}`; o.fillStyle = css(txt, 0.46); o.textBaseline = 'middle';
    const mw = INS.meridianHalf * W;
    for (let d = -40; d <= 40; d += 20) { if (!d) continue; o.textAlign = 'right'; o.fillText(`${d > 0 ? '+' : '−'}${Math.abs(d)}`, g.xc - mw - 3 * unit, g.yEq - d * g.ky); }
    o.font = `600 ${Math.max(8, 10.5 * unit)}px ${F_ZH}`; o.textAlign = 'left';
    for (let q = 60; q <= 120; q += 20) o.fillText(cnNum(q), g.xc + mw + 3 * unit, g.yEq - (90 - q / GU) * g.ky);
    // ---- RA numerals and lodge names on the turning band (compressed toward the limbs, as on a cylinder)
    const onDrum = (u: number, v: number, text: string, font: string, alpha: number) => {
      const p = project(g, sky.lst, u, v); if (p.front < 0.2) return;
      o.save(); o.translate(p.x, p.y); o.scale(Math.max(0.2, p.front), 1); o.font = font; o.fillStyle = css(txt, alpha * sstep(0.2, 0.5, p.front)); o.textAlign = 'center'; o.fillText(text, 0, 0); o.restore();
    };
    o.textBaseline = 'middle';
    for (let a = 0; a < 360; a += 30) onDrum(a, INS.band.top - 4.8, `${a}°`, `${Math.max(8, 10.5 * unit)}px ${F_MONO}`, 0.6);
    this.cat.lodges.forEach((l, i) => {
      const mid = l.ra + l.span / 2;
      onDrum(mid, (INS.band.mid + INS.band.bot) / 2 - (l.span < 3 ? 1.6 : 0) + (i % 2 ? 0.5 : -0.5), l.zh, `600 ${Math.max(10, 15 * unit)}px ${F_ZH}`, 0.78);
    });
    // ---- bottom line: the solar term the Sun is in; the scale legend
    const term = solarTermAt(now), nd = new Date(term.next.at + 8 * 3600e3);
    o.textBaseline = 'alphabetic'; o.font = `600 ${fs * 0.86}px ${F_ZH}`; o.fillStyle = css(txt, 0.7); o.textAlign = 'left';
    o.fillText(`${term.name}  →  ${term.next.name} ${nd.getUTCMonth() + 1}月${nd.getUTCDate()}日`, INS.x0 * W, 0.962 * H);
    o.font = `${fm}px ${F_MONO}`; o.fillStyle = css(txt, 0.5); o.textAlign = 'right';
    o.fillText('赤经 360° ／ 周天 365¼ 度 · 二十八宿', INS.x1 * W, 0.962 * H);
    // ---- 蟾影: a faint toad on the magnified full moon, six seconds
    const ta = this.t - this.toad;
    if (ta < 6) {
      const mp = project(g, sky.lst, sky.moon.ra, sky.moon.dec), r = Math.max(5.5 * unit, 2 * Math.asin(1737.4 / sky.moon.dist) / D2R * g.R * D2R) * 4;
      o.save(); o.beginPath(); o.arc(mp.x, mp.y, r * 0.98, 0, Math.PI * 2); o.clip();
      o.globalAlpha = 0.3 * sstep(0, 1.2, ta) * (1 - sstep(4.5, 6, ta)); drawToad(o, mp.x, mp.y + r * 0.08, r * 0.62); o.restore();
    }
    // ---- tags
    this.drawTags(o, night, unit);
    if (dim > 0) { o.fillStyle = `rgba(0,0,0,${0.4 * dim})`; o.fillRect(0, 0, W, H); }
  }

  private drawTags(o: CanvasRenderingContext2D, night: number, unit: number) {
    for (const T of this.tags) {
      const age = this.t - T.t0, a = sstep(0, 0.25, age) * (1 - sstep(T.dur - 0.6, T.dur, age));
      const f1 = Math.max(11, 15 * unit), f2 = Math.max(10, 13.5 * unit), pad = f1 * 0.55;
      o.save(); o.globalAlpha = a; o.font = `600 ${f1}px ${F_ZH}`; const w1 = o.measureText(T.l1).width;
      o.font = `${T.la ? 'italic ' : ''}${f2}px ${T.la ? F_LA : F_MONO}`; const w2 = T.l2 ? o.measureText(T.l2).width : 0;
      const bw = Math.max(w1, w2) + pad * 2, bh = pad * 2 + f1 + (T.l2 ? f2 * 1.3 : 0);
      let x = T.x + 0.01 * this.w, y = T.y - bh - 0.012 * this.h; if (x + bw > this.w - 4) x = T.x - bw - 0.01 * this.w; if (y < 4) y = T.y + 0.015 * this.h;
      o.beginPath(); o.roundRect(x, y, bw, bh, pad * 0.4); o.fillStyle = night > 0.45 ? 'rgba(14,24,36,0.88)' : 'rgba(238,241,236,0.92)'; o.fill();
      o.strokeStyle = css(C.bronze, 0.85); o.lineWidth = Math.max(1, this.w / 2000); o.stroke();
      o.fillStyle = night > 0.45 ? css(C.moon) : css(C.ink); o.textAlign = 'left'; o.textBaseline = 'top';
      o.font = `600 ${f1}px ${F_ZH}`; o.fillText(T.l1, x + pad, y + pad);
      if (T.l2) { o.font = `${T.la ? 'italic ' : ''}${f2}px ${T.la ? F_LA : F_MONO}`; o.globalAlpha = a * 0.82; o.fillText(T.l2, x + pad, y + pad + f1 * 1.25); }
      o.restore();
    }
  }

  private tag(l1: string, l2: string, x: number, y: number, dur = 6, la = false) { this.tags = [{ l1, l2, x, y, t0: this.t, dur, la }]; this.overlayKey = ''; }

  input(kind: 'down' | 'click', x: number, y: number) {
    if (kind !== 'click') return;
    const g = this.g, sky = this.sky, unit = g.H / 1080, now = this.clock.now();
    // seals
    for (const r of this.scroll.sealRects) if (Math.abs(x - r.x) < r.s / 2 && Math.abs(y - r.y) < r.s / 2) return this.tag(`印 · ${r.seal.text}`, r.seal.note, x, y, 5);
    if (x < INS.x0 * this.w) return;
    const ecl = this.eclipse ? (now < this.eclipse.enter ? `今夜入影 ${hhmm(this.eclipse.enter)} · 出影 ${hhmm(this.eclipse.exit)}` : `影中 · ${hhmm(this.eclipse.exit)} 出影`) : '';
    // the zenith anchor station
    if (Math.hypot(x - g.xc, y - g.yEq) < 11 * unit) return this.tag('天顶锚站 · 系绳之端', `GEO 104°E · 35 786 km${ecl ? ' · ' + ecl : ''}`, x, y);
    // GEO nails
    if (Math.abs(y - g.yEq) < 7 * unit) {
      let best: GeoStation | null = null, bd = 9 * unit;
      for (const s of this.geo) { const d = Math.abs(haX(g, s.ha) - x); if (d < bd) { bd = d; best = s; } }
      if (best) return this.tag(`同步轨道站 · ${best.lon}°E`, `GEO · 35 786 km${best.lit < 0.5 ? ' · 此刻在地影中' : ''}${ecl && best.dlon === 0 ? ' · ' + ecl : ''}`, x, y);
    }
    // Moon, Sun
    const mp = project(g, sky.lst, sky.moon.ra, sky.moon.dec);
    if (mp.front > 0.04 && Math.hypot(x - mp.x, y - mp.y) < 12 * unit) {
      const k = sky.illum, name = k > 0.985 ? '望' : k < 0.015 ? '朔' : Math.abs(k - 0.5) < 0.04 ? (sky.waxing ? '上弦' : '下弦') : k < 0.5 ? (sky.waxing ? '蛾眉' : '残月') : (sky.waxing ? '盈凸' : '亏凸');
      const l = lunarDate(now);
      if (k >= 0.98 && night(sky) > 0.5) { this.toad = this.t; return this.tag(`月 · 望 · 蟾影`, `张衡《灵宪》：姮娥遂托身于月，是为蟾蜍`, x, y, 6); }
      return this.tag(`月 · ${name} · ${monthName(l.month, l.leap)}${dayName(l.day)}`, `Moon · ${(k * 100).toFixed(0)}% lit · ${Math.round(sky.moon.dist).toLocaleString('en')} km`, x, y, 6, true);
    }
    const sp = project(g, sky.lst, sky.sun.ra, sky.sun.dec);
    if (sp.front > 0.04 && Math.hypot(x - sp.x, y - sp.y) < 15 * unit) {
      const term = solarTermAt(now), days = Math.floor((now - term.at) / 86400e3);
      return this.tag(`日躔${lodgeOf(sky.sun.ra, this.cat.lodges).zh}宿 · ${term.name}${days > 0 ? `后${cnNum(days)}日` : ''}`, `Sun · λ ${sky.sun.lam.toFixed(1)}°`, x, y, 6, true);
    }
    // the lodge band
    const v = (g.yEq - y) / g.ky;
    if (v < INS.band.top && v > INS.band.bot && Math.abs(x - g.xc) < g.R) {
      const u = wrap180(sky.lst - Math.asin((x - g.xc) / g.R) / D2R) , l = lodgeOf((u + 360) % 360, this.cat.lodges), st = this.cat.stars.find(s => s.hr === l.hr)!;
      return this.tag(`${l.zh}宿 · 宿度 ${(l.span * GU).toFixed(1)}`, `距星 ${st.zh} · ${st.bayer}${st.la ? ' · ' + st.la : ''}`, x, y, 6);
    }
    // the meridian ring
    if (Math.abs(x - g.xc) < INS.meridianHalf * this.w * 1.6 && v < 46 && v > -46) {
      const l = lodgeOf(sky.lst, this.cat.lodges), lh = sky.lst / 15;
      return this.tag(`子午环 · 中星 ${l.zh}宿`, `Meridian · LST ${Math.floor(lh)}h${String(Math.floor((lh % 1) * 60)).padStart(2, '0')}m · ${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}°`, x, y, 5);
    }
    // stars: the brightest near the click wins
    let best: { s: CatStar; score: number; x: number; y: number } | null = null;
    for (const s of this.cat.stars) {
      if (Math.abs(s.dec) > 45.6) continue;
      const p = project(g, sky.lst, s.ra, s.dec); if (p.front < 0.05) continue;
      const d = Math.hypot(p.x - x, p.y - y); if (d > 12 * unit) continue;
      const score = d / unit - 1.6 * (5.5 - s.v);
      if (!best || score < best.score) best = { s, score, x: p.x, y: p.y };
    }
    if (best) {
      const s = best.s, r = ruSu(s.ra, s.dec, this.cat.lodges);
      const l1 = s.zh ? `${s.zh}${s.lodge ? ' · ' + s.lodge + '宿距星' : ''}` : `入${r.lodge}宿 ${r.du.toFixed(1)} 度 · 去极 ${r.quji.toFixed(1)} 度`;
      const l2 = `${s.bayer || 'HR ' + s.hr}${s.la ? ' · ' + s.la : ''} · ${s.v.toFixed(2)} mag`;
      return this.tag(l1, l2, best.x, best.y, 6, true);
    }
  }
}

const night = (sky: Sky) => 1 - sstep(-9, -2, sky.sunAlt);

/** A seated toad seen from above, in moon-shadow grey (unit = body half-length). */
function drawToad(o: CanvasRenderingContext2D, x: number, y: number, s: number) {
  o.fillStyle = 'rgb(70,78,88)'; o.strokeStyle = 'rgb(70,78,88)'; o.lineCap = 'round'; o.lineJoin = 'round';
  o.beginPath(); o.ellipse(x, y + 0.1 * s, 0.46 * s, 0.56 * s, 0, 0, Math.PI * 2); o.fill();                       // body
  o.beginPath(); o.ellipse(x, y - 0.5 * s, 0.32 * s, 0.24 * s, 0, 0, Math.PI * 2); o.fill();                       // head
  for (const sx of [-1, 1]) {
    o.beginPath(); o.arc(x + sx * 0.2 * s, y - 0.62 * s, 0.09 * s, 0, Math.PI * 2); o.fill();                         // eyes
    o.lineWidth = 0.13 * s; o.beginPath(); o.moveTo(x + sx * 0.3 * s, y - 0.25 * s); o.lineTo(x + sx * 0.62 * s, y - 0.32 * s); o.lineTo(x + sx * 0.72 * s, y - 0.55 * s); o.stroke();   // fore leg
    o.lineWidth = 0.17 * s; o.beginPath(); o.moveTo(x + sx * 0.36 * s, y + 0.42 * s); o.quadraticCurveTo(x + sx * 0.95 * s, y + 0.35 * s, x + sx * 0.78 * s, y + 0.82 * s); o.lineTo(x + sx * 0.98 * s, y + 0.95 * s); o.stroke();   // hind leg
  }
}

function sunVectorZ(sky: Sky) { return Math.cos(sky.sun.dec * D2R) * Math.cos(sky.sunHA * D2R); }
