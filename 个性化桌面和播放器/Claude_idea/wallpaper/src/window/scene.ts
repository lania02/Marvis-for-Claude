// The window (内屏): orchestrates clock → sky → state → flock → render.
// Render order: backdrop (cached sky) → celestial layer (stars, Moon, GEO chain; refreshed ~2 s) → high clouds
// → roof → low clouds → cranes + tether + collar (one 工笔 pass, depth-sorted) → 2D overlay (air: floodlight,
// climber, meteors, glass; then instruments, living roof details, dimming).
import params from '../sim/params.json';
import { skyAt, terminatorHeight, findSunset, Sky } from '../astro/ephemeris';
import { resolve, freshness, deepNight, nightDepartureGate, sstep, AttentionBudget, Resolved } from '../core/state';
import { CraneRenderer, cropTo, Light, Region } from '../crane/renderer';
import { buildCrane, BONES } from '../crane/rig';
import { ident } from '../gl/mat4';
import { WindowCamera, CAM } from './camera';
import { Backdrop, LayerBlit, Compositor } from './backdrop';
import { drawRoof, ROOF } from './roof';
import { drawOverlay, Ring, DIAL, POD } from './overlay';
import { FlockController } from './flockctl';
import { buildTether, buildCollar } from './hardware';
import { palAt, nightOf, mix } from './palette';
import { Clouds } from './clouds';
import { drawCelestial, drawAir } from './nightsky';

const D2R = Math.PI / 180;
const IDENT_BONES = (() => { const b = new Float32Array(16 * BONES); for (let i = 0; i < BONES; i++) b.set(ident(), i * 16); return b; })();
const minuteCST = (ms: number) => (((ms / 60000 + 8 * 60) % 1440) + 1440) % 1440;

/** Sun direction in window-world coordinates (y up, −z = azimuth 245°), latitude 0. */
function sunWorld(sky: Sky): [number, number, number] {
  const dec = sky.sun.dec * D2R, H = sky.sunHA * D2R;
  const east = -Math.cos(dec) * Math.sin(H), north = Math.sin(dec), up = Math.cos(dec) * Math.cos(H);
  const az = Math.atan2(east, north), el = Math.atan2(up, Math.hypot(east, north)), d = az - CAM.az * D2R;
  return [Math.sin(d) * Math.cos(el), Math.sin(el), -Math.cos(d) * Math.cos(el)];
}

export interface Clock { now(): number }
export const wallClock: Clock = { now: () => Date.now() };

export class WindowScene {
  readonly cam = new WindowCamera();
  private back: Backdrop; private roofLayer: LayerBlit; private cranes: CraneRenderer;
  private meshCrane: number; private meshTether: number; private meshCollar: number;
  private roofCanvas = document.createElement('canvas'); private roofKey = '';
  readonly flock = new FlockController();
  readonly budget: AttentionBudget;
  private rings: Ring[] = []; private hist: Array<[number, number]> = []; private histAcc = 0;
  private lastLst = -1; private sunsetDay = -1; private sunsetMs = 0; private sunsetH6 = 0;
  private flood = 0; private dark = 0; private t = 0;
  private frogState = { blink: 0, look: 0, moonWatch: 0, scarf: false };
  private compose: Compositor; private celHas = false;
  private clouds: Clouds; private celestial: LayerBlit; private celCanvas = document.createElement('canvas'); private celAt = -1e9; private celKey = '';
  private climb: { t0: number; dur: number } | null = null; private nextClimb = 20; private passing = 0;
  private climbRng = 7;
  /** Agent lights: null = Hub not connected (the honest default until P7); the review page shows a sample. */
  agents: Array<number | 'dan'> | null = null;
  paused = false; focus = false; develop = false; icons = false; powerSave = false; musicClarity = 0;
  lastInputMs = 0; sky: Sky; state!: Resolved; w = 1; h = 1;

  constructor(private gl: WebGL2RenderingContext, private overlay: CanvasRenderingContext2D, private clock: Clock = wallClock, storage: Storage | null = null) {
    this.back = new Backdrop(gl); this.roofLayer = new LayerBlit(gl); this.clouds = new Clouds(gl); this.celestial = new LayerBlit(gl); this.compose = new Compositor(gl);
    this.cranes = new CraneRenderer(gl); this.meshCrane = this.cranes.addMesh(buildCrane());
    this.meshTether = this.cranes.addMesh(buildTether(this.tetherBase())); this.meshCollar = this.cranes.addMesh(buildCollar(195));
    this.budget = new AttentionBudget(storage);
    this.lastInputMs = clock.now();
    this.sky = skyAt(clock.now());
  }

  private climbHeight() { return this.climb ? this.tetherBase() + (this.t - this.climb.t0) * 8 : 0; }
  /** Debug/review: launch a climber now. */
  launchClimber() { this.climb = { t0: this.t, dur: 30 }; }

  private tetherBase() { const q = (0.5 - (ROOF.ridgeY - 0.026)) / 1.237; return CAM.anchorDist * (1 + q) / (1 - q); }

  resize(w: number, h: number) { this.w = w; this.h = h; this.cam.resize(w, h); this.roofKey = ''; this.celKey = ''; }

  input(kind: 'down' | 'click', x: number, y: number) {
    this.lastInputMs = this.clock.now();
    if (kind !== 'click') return;
    const W = this.w, H = this.h;
    if (Math.hypot(x - DIAL.x * W, y - DIAL.y * H) < DIAL.r * W * 1.35) { this.develop = !this.develop; return; }
    if (Math.abs(x - POD.x * W) < 0.022 * W && Math.abs(y - POD.y * H) < 0.032 * H) { this.frogState = { ...this.frogState, blink: 1, look: x > POD.x * W ? 1 : -1 }; return; }
    if (x < 0.28 * W || y > (ROOF.ridgeY - 0.01) * H) return;   // icon zone and roof are not sky
    this.flock.click(x, y, this.state?.collapseAllowed ?? true);
    this.rings.push({ x, y, t0: this.t, tau: Math.max(2, Math.min(25, this.flock.tau)) });
    if (this.rings.length > 12) this.rings.shift();
  }

  /** Sunset choreography weights, derived from the clock alone (deterministic; no script state). */
  private choreography(now: number) {
    const day = Math.floor((now + 8 * 3600e3) / 86400e3);
    if (day !== this.sunsetDay) {
      const d0 = day * 86400e3 - 8 * 3600e3;
      this.sunsetDay = day; this.sunsetMs = findSunset(d0 + 16 * 3600e3, d0 + 21 * 3600e3);
      this.sunsetH6 = findSunset(this.sunsetMs, this.sunsetMs + 3600e3, -6);
    }
    const s = (now - this.sunsetMs) / 1000;
    const paint = sstep(-60, -30, s) * (1 - sstep(20, 30, s));
    const mast = sstep(-20, -17, s) * (1 - sstep(0, 4, (now - this.sunsetH6) / 1000));
    return { paint, mast, moment: s > -240 && now < this.sunsetH6 + 4000 };
  }

  update(dt: number) {
    this.t += dt;
    const now = this.clock.now(), sky = this.sky = skyAt(now), minute = minuteCST(now);
    const idleS = (now - this.lastInputMs) / 1000;
    const fresh = freshness(idleS, minute, this.powerSave);
    const ch = this.choreography(now);
    this.flock.cBase = nightDepartureGate(minute, idleS, sky.sunAlt) ? 5 : params.control.c_base_day;
    this.state = resolve({ paused: this.paused, focus: this.focus, freshness: fresh, phase: this.flock.phase, sunsetMoment: ch.moment, music: this.musicClarity > 0 });
    if (!this.state.render) return;
    this.flock.update(dt, this.cam, { collapseAllowed: this.state.collapseAllowed, perchRidge: this.state.perchRidge, paintW: this.state.paint ? ch.paint : 0, mastW: this.state.paint ? ch.mast : 0, sunAlt: sky.sunAlt, musicClarity: this.musicClarity });
    this.flood += ((sky.sunAlt < -1.2 ? 1 : 0) - this.flood) * Math.min(1, dt / 2.5);
    const gone = this.flock.phase === 'departing' || this.flock.phase === 'gone';
    this.dark += ((gone ? 1 : 0) - this.dark) * Math.min(1, dt / 1.5);
    this.frogState.blink = Math.max(0, this.frogState.blink - dt * 4); this.frogState.look *= Math.exp(-dt / 3);
    const month = new Date(now + 8 * 3600e3).getUTCMonth() + 1;
    this.frogState.scarf = month === 12 || month <= 2;
    this.frogState.moonWatch += ((sky.illum >= 0.98 && sky.sunAlt < -6 && !this.focus ? 1 : 0) - this.frogState.moonWatch) * Math.min(1, dt / 4);
    // climbers: Poisson departures (mean ~32 min, at least 25 min apart), 8 m/s — ~30 s across the frame
    if (!this.climb && this.t > this.nextClimb && !this.focus && this.state.render) { this.climb = { t0: this.t, dur: 30 }; this.climbRng = (this.climbRng * 16807) % 2147483647; this.nextClimb = this.t + 1500 + (-Math.log(1 - (this.climbRng % 10000) / 10000.5) * 420); }
    if (this.climb) { const hgt = this.climbHeight(); this.passing = Math.max(this.passing * Math.exp(-dt / 1.2), Math.abs(hgt - 195) < 6 ? 1 : 0); if (this.t - this.climb.t0 > this.climb.dur) this.climb = null; }
    this.rings = this.rings.filter(r => this.t - r.t0 < r.tau + 1.4);
    this.histAcc += dt; if (this.histAcc > 0.5 && Number.isFinite(this.flock.lambda)) { this.histAcc = 0; this.hist.push([this.flock.lambda, this.flock.lambdaArg]); if (this.hist.length > 12) this.hist.shift(); }
  }

  private light(sky: Sky, night: number): Light {
    const h = sky.sunAlt, dusk = (1 - sstep(2, 8, h)) * sstep(-4, -1, h);
    const dayK = [0.35, 0.34, 0.32], duskK = [0.75, 0.46, 0.2], nightK = [0.1, 0.12, 0.16];
    const key = h > -1 ? mix(dayK, duskK, dusk) : mix(duskK, nightK, sstep(-1, -6, h));
    const ambTop = mix(mix([0.86, 0.9, 0.92], [0.62, 0.62, 0.7], dusk), [0.3, 0.34, 0.4], night);
    const ambBottom = mix(mix([0.9, 0.92, 0.92], [0.7, 0.62, 0.58], dusk), [0.26, 0.28, 0.32], night);
    return { keyDir: h > -6 ? sunWorld(sky) : [-0.3, 0.9, 0.2], keyCol: key as [number, number, number], ambTop: ambTop as [number, number, number], ambBottom: ambBottom as [number, number, number], flood: [0.55 * this.flood, 0.38 * this.flood, 0.2 * this.flood] };
  }

  render() {
    if (!this.state?.render) return;
    const W = this.w, H = this.h, sky = this.sky, pal = palAt(sky.sunAlt), night = nightOf(sky.sunAlt);
    const sun = sunWorld(sky);
    this.back.draw(W, H, sun, sky.sunAlt, night, pal, 0.28);
    // celestial layer: stars, Moon, GEO chain — they move slowly, so redraw and upload about every 2 s
    const ck = `${W}x${H}`;
    if (night > 0.05 && (ck !== this.celKey || Math.abs(this.t - this.celAt) > 2 || Math.abs(sky.lst - this.lastLst) > 0.5)) {
      this.celKey = ck; this.celAt = this.t; this.lastLst = sky.lst; this.celCanvas.width = W; this.celCanvas.height = H;
      drawCelestial(this.celCanvas.getContext('2d')!, this.cam, sky, night); this.celestial.upload(this.celCanvas); this.celHas = true;
    }
    // clouds: sun direction on screen for the rim light; low clouds sink toward the gate before sunset
    const sp = this.cam.project(sun[0] * 1e4, sun[1] * 1e4, sun[2] * 1e4), sd = Math.hypot(sp.x - W / 2, sp.y - H / 2) || 1;
    const sunScr: [number, number] = [(sp.x - W / 2) / sd, -(sp.y - H / 2) / sd];
    const lowSun = (1 - sstep(4, 15, sky.sunAlt)) * sstep(-5, -0.5, sky.sunAlt);
    const toSunset = (this.clock.now() - this.sunsetMs) / 1000, lower = 0.03 * sstep(-240, -60, toSunset) * (1 - sstep(60, 300, toSunset));
    this.clouds.update(W, H, { t: this.t, night, low: lowSun, flood: this.flood, zone: 0.28, lower, cloud: pal.cloud, shade: mix(pal.cloud, pal.zen, 0.35), rim: [1.0, 0.8, 0.55], sunScr });
    const glint = Math.round(lowSun * 10) / 10;
    const rk = `${W}x${H}|${Math.round(sky.sunAlt * 4)}|${glint}`;
    if (rk !== this.roofKey) { this.roofKey = rk; this.roofCanvas.width = W; this.roofCanvas.height = H; drawRoof(this.roofCanvas.getContext('2d')!, W, H, pal, glint); this.roofLayer.upload(this.roofCanvas); }
    this.compose.draw(W, H, { sky: this.back.texture, cel: this.celestial.texture, high: this.clouds.texture(0), roof: this.roofLayer.texture, low: this.clouds.texture(1) }, night > 0.05 && this.celHas);
    // 工笔 passes. The tether gets a narrow full-height column batch; the flock batch covers only the cranes'
    // bounding box and also draws the tether there, so depth ordering against the tether stays correct.
    const vpFor = (r: Region) => cropTo(this.cam.vp, r, W, H);
    const L = this.light(sky, night), term = sky.sunAlt > -0.57 ? -1e9 : terminatorHeight(sky.sunAlt);
    const cam = this.cam.eye, tetherModel = ident(); tetherModel[14] = -CAM.anchorDist;
    const ink: [number, number, number, number] = night > 0.5 ? [0.04, 0.05, 0.06, 0.9] : [0.114, 0.137, 0.153, 0.85];
    const hw = (vp: Float32Array) => {
      this.cranes.draw(this.meshTether, vp, tetherModel, IDENT_BONES, cam, L, 250, term, 58, 0);
      this.cranes.draw(this.meshCollar, vp, tetherModel, IDENT_BONES, cam, L, 251, term, 58, 0.6);
    };
    const tx = CAM.tetherX * W, colW = Math.max(12, Math.round(0.03 * W)), anchorY = Math.round((ROOF.ridgeY - 0.02) * H);
    const col: Region = { x: Math.max(0, Math.round(tx - colW / 2)), y: H - anchorY, w: colW, h: anchorY };
    this.cranes.begin(col); hw(vpFor(col)); this.cranes.finish(ink);
    // one small region per crane (merged where they overlap): cranes cover a few % of their bounding box
    type Rect = { x0: number; y0: number; x1: number; y1: number; members: number[] };
    let rects: Rect[] = [];
    this.flock.out.forEach((c, i) => {
      if (!c.visible) return;
      const q = this.cam.project(c.pos[0] + 2.4, c.pos[1], c.pos[2]), span = Math.hypot(q.x - c.screen.x, q.y - c.screen.y);
      const r = Math.max(24, span * 2.2 + 8);
      rects.push({ x0: c.screen.x - r, y0: c.screen.y - r, x1: c.screen.x + r, y1: c.screen.y + r, members: [i] });
    });
    for (let merged = true; merged;) {
      merged = false;
      outer: for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
        const A = rects[a], B = rects[b];
        const gap = 0.03 * W;                                  // merge near neighbours too: fewer batches, less fixed cost
        if (A.x0 < B.x1 + gap && B.x0 < A.x1 + gap && A.y0 < B.y1 + gap && B.y0 < A.y1 + gap) {
          rects[a] = { x0: Math.min(A.x0, B.x0), y0: Math.min(A.y0, B.y0), x1: Math.max(A.x1, B.x1), y1: Math.max(A.y1, B.y1), members: [...A.members, ...B.members] };
          rects.splice(b, 1); merged = true; break outer;
        }
      }
    }
    for (const R of rects) {
      const x0 = Math.max(0, Math.floor(R.x0)), x1 = Math.min(W, Math.ceil(R.x1)), y0 = Math.max(0, Math.floor(R.y0)), y1 = Math.min(H, Math.ceil(R.y1));
      if (x1 <= x0 || y1 <= y0) continue;
      const region: Region = { x: x0, y: H - y1, w: x1 - x0, h: y1 - y0 }, vp = vpFor(region);
      this.cranes.begin(region);
      if (x0 < tx + colW && x1 > tx - colW) hw(vp);                 // tether inside this region: keep depth order
      for (const i of R.members) {
        const c = this.flock.out[i], q = this.cam.project(c.pos[0] + 2.4, c.pos[1], c.pos[2]), span = Math.hypot(q.x - c.screen.x, q.y - c.screen.y);
        // ink weight by apparent size: far cranes carry lighter lines (aerial perspective in the line work)
        this.cranes.draw(this.meshCrane, vp, c.model, c.bones, cam, L, i + 1, term, 58, Math.max(0.2, Math.min(1, (span - 10) / 50)));
      }
      this.cranes.finish(ink);
    }
    // overlay
    const now = this.clock.now(), minute = minuteCST(now), f = this.flock;
    const readouts = f.metricsValid()
      ? [`O_r   ${f.order.axisRot.toFixed(2)}`, `|λ̂|   ${f.lambda.toFixed(2)}`, `τ̂     ${f.tau.toFixed(1)} s`, `c     ${f.c.toFixed(2)}`]
      : ['无测量', f.phase === 'mill' || f.phase === 'near' ? '飞行个体 < 16' : `相：${f.phase}`];
    if (f.fields.composition) readouts.push('外加场 · 构图场 开');
    if (f.fields.migration) readouts.push('外加场 · 迁徙场 开');
    if (f.fields.return) readouts.push('外加场 · 回归场 开');
    this.overlay.clearRect(0, 0, W, H);
    const d = new Date(now + 8 * 3600e3);
    drawAir(this.overlay, this.cam, sky, { t: this.t, night, flood: this.flood, minute, month: d.getUTCMonth() + 1, day: d.getUTCDate(),
      climb: this.climb ? { h: this.climbHeight(), passing: this.passing } : null, lampGlow: night * (1 - deepNight(minute)) });
    drawOverlay(this.overlay, W, H, {
      t: this.t, night, flood: this.flood, dim: deepNight(minute), focus: this.focus,
      lambda: f.lambda, lambdaArg: f.lambdaArg, valid: f.metricsValid(), dark: this.dark, h1: f.h1, h1Visible: this.develop || f.phase !== 'mill',
      develop: this.develop, readouts, rings: this.rings, roofCol: pal.roof, frog: this.frogState,
      agents: this.agents, icons: this.icons,
      clock: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`,
    }, this.hist);
  }
}

