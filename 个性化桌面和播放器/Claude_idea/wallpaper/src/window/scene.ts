// The window (内屏): orchestrates clock → sky → state → flock → render.
// Render order: backdrop (cached) → roof layer → cranes + tether + collar (one 工笔 pass, depth-sorted)
// → 2D overlay (instruments, living roof details, dimming).
import params from '../sim/params.json';
import { skyAt, terminatorHeight, findSunset, Sky } from '../astro/ephemeris';
import { resolve, freshness, deepNight, nightDepartureGate, sstep, AttentionBudget, Resolved } from '../core/state';
import { CraneRenderer, cropTo, Light, Region } from '../crane/renderer';
import { buildCrane, BONES } from '../crane/rig';
import { ident } from '../gl/mat4';
import { WindowCamera, CAM } from './camera';
import { Backdrop, LayerBlit } from './backdrop';
import { drawRoof, ROOF } from './roof';
import { drawOverlay, Ring, DIAL, POD } from './overlay';
import { FlockController } from './flockctl';
import { buildTether, buildCollar } from './hardware';
import { palAt, nightOf, mix } from './palette';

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
  private sunsetDay = -1; private sunsetMs = 0; private sunsetH6 = 0;
  private flood = 0; private dark = 0; private t = 0;
  private frogState = { blink: 0, look: 0 };
  paused = false; focus = false; develop = false; icons = false; powerSave = false; musicClarity = 0;
  lastInputMs = 0; sky: Sky; state!: Resolved; w = 1; h = 1;

  constructor(private gl: WebGL2RenderingContext, private overlay: CanvasRenderingContext2D, private clock: Clock = wallClock, storage: Storage | null = null) {
    this.back = new Backdrop(gl); this.roofLayer = new LayerBlit(gl);
    this.cranes = new CraneRenderer(gl); this.meshCrane = this.cranes.addMesh(buildCrane());
    this.meshTether = this.cranes.addMesh(buildTether(this.tetherBase())); this.meshCollar = this.cranes.addMesh(buildCollar(195));
    this.budget = new AttentionBudget(storage);
    this.lastInputMs = clock.now();
    this.sky = skyAt(clock.now());
  }

  private tetherBase() { const q = (0.5 - (ROOF.ridgeY - 0.026)) / 1.237; return CAM.anchorDist * (1 + q) / (1 - q); }

  resize(w: number, h: number) { this.w = w; this.h = h; this.cam.resize(w, h); this.roofKey = ''; }

  input(kind: 'down' | 'click', x: number, y: number) {
    this.lastInputMs = this.clock.now();
    if (kind !== 'click') return;
    const W = this.w, H = this.h;
    if (Math.hypot(x - DIAL.x * W, y - DIAL.y * H) < DIAL.r * W * 1.35) { this.develop = !this.develop; return; }
    if (Math.abs(x - POD.x * W) < 0.022 * W && Math.abs(y - POD.y * H) < 0.032 * H) { this.frogState = { blink: 1, look: x > POD.x * W ? 1 : -1 }; return; }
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
    this.back.draw(W, H, sunWorld(sky), sky.sunAlt, night, pal, 0.28);
    const rk = `${W}x${H}|${Math.round(sky.sunAlt * 4)}`;
    if (rk !== this.roofKey) { this.roofKey = rk; this.roofCanvas.width = W; this.roofCanvas.height = H; drawRoof(this.roofCanvas.getContext('2d')!, W, H, pal); this.roofLayer.upload(this.roofCanvas); }
    this.roofLayer.draw(W, H);
    // one 工笔 pass for cranes + tether + collar over the flock's bounding region (plus the tether column)
    let x0 = CAM.tetherX * W - 0.03 * W, x1 = CAM.tetherX * W + 0.03 * W, y0 = 0, y1 = (ROOF.ridgeY) * H;
    for (const c of this.flock.out) if (c.visible) { const pad = 0.06 * H; x0 = Math.min(x0, c.screen.x - pad); x1 = Math.max(x1, c.screen.x + pad); y0 = Math.min(y0, c.screen.y - pad); y1 = Math.max(y1, c.screen.y + pad); }
    x0 = Math.max(0, Math.floor(x0)); x1 = Math.min(W, Math.ceil(x1)); y0 = Math.max(0, Math.floor(y0)); y1 = Math.min(H, Math.ceil(y1));
    const region: Region = { x: x0, y: H - y1, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
    const vp = cropTo(this.cam.vp, region, W, H), L = this.light(sky, night), term = sky.sunAlt > -0.57 ? -1e9 : terminatorHeight(sky.sunAlt);
    const cam = this.cam.eye, tetherModel = ident(); tetherModel[14] = -CAM.anchorDist;
    this.cranes.begin(region);
    this.cranes.draw(this.meshTether, vp, tetherModel, IDENT_BONES, cam, L, 250, term, 58, 0);
    this.cranes.draw(this.meshCollar, vp, tetherModel, IDENT_BONES, cam, L, 251, term, 58, 0.6);
    this.flock.out.forEach((c, i) => {
      if (!c.visible) return;
      // ink weight by apparent size: far cranes carry lighter lines (aerial perspective in the line work)
      const q = this.cam.project(c.pos[0] + 2.4, c.pos[1], c.pos[2]), span = Math.hypot(q.x - c.screen.x, q.y - c.screen.y);
      const inkW = Math.max(0.2, Math.min(1, (span - 10) / 50));
      this.cranes.draw(this.meshCrane, vp, c.model, c.bones, cam, L, i + 1, term, 58, inkW);
    });
    this.cranes.finish(night > 0.5 ? [0.04, 0.05, 0.06, 0.9] : [0.114, 0.137, 0.153, 0.85]);
    // overlay
    const now = this.clock.now(), minute = minuteCST(now), f = this.flock;
    const readouts = f.metricsValid()
      ? [`O_r   ${f.order.axisRot.toFixed(2)}`, `|λ̂|   ${f.lambda.toFixed(2)}`, `τ̂     ${f.tau.toFixed(1)} s`, `c     ${f.c.toFixed(2)}`]
      : ['无测量', f.phase === 'mill' || f.phase === 'near' ? '飞行个体 < 16' : `相：${f.phase}`];
    if (f.fields.composition) readouts.push('外加场 · 构图场 开');
    if (f.fields.migration) readouts.push('外加场 · 迁徙场 开');
    if (f.fields.return) readouts.push('外加场 · 回归场 开');
    drawOverlay(this.overlay, W, H, {
      t: this.t, night, flood: this.flood, dim: deepNight(minute), focus: this.focus,
      lambda: f.lambda, lambdaArg: f.lambdaArg, valid: f.metricsValid(), dark: this.dark, h1: f.h1, h1Visible: this.develop || f.phase !== 'mill',
      develop: this.develop, readouts, rings: this.rings, roofCol: pal.roof, frog: this.frogState,
      agents: [0.7, 0, 0.8, 0, 0, 0.6, 'dan', 0, 0.5, 0, 0.75, 0], icons: this.icons,
      clock: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(Math.floor(minute % 60)).padStart(2, '0')}`,
    }, this.hist);
  }
}

