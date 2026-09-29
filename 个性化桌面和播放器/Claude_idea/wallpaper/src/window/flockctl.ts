// Flock controller: the real Couzin sim (P1 parameters) plus everything the window layers on top of it —
// control parameter c(t), phases, the three disclosed external fields (sunset composition, migration,
// return), perching, wingbeats, and the online metrics read by the dial.
import params from '../sim/params.json';
import { Flock, DEFAULT_PARAMS } from '../sim/flock3d';
import { var1Eig, tauHat, h1Persistence } from '../sim/metrics';
import { poseBones, BONES } from '../crane/rig';
import { frame, Mat4 } from '../gl/mat4';
import { WindowCamera } from './camera';
import { perchPoints } from './roof';
import { FlockPhase } from '../core/state';

const N = params.model.n, TS = params.display.time_scale, M2W = params.display.metres_per_body_length;
const CENTER_Y = 118, AXIS_Z = -100, WINGBEAT_HZ = 2.6;
// Stylisation: cranes drawn 1.8× life size (the painting's proportions), so a 2.4 m span reads at wallpaper scale.
const BIRD_SCALE = 1.8, FOOT_DROP = 0.95 * BIRD_SCALE;
const PAINT: [number, number, number, number][] = [[.42, .22, -20, 1], [.50, .13, 10, .9], [.585, .27, 160, 1.1], [.47, .40, -35, 1], [.63, .12, 190, .85], [.73, .20, -10, 1.15], [.55, .52, 25, .95], [.80, .33, 200, 1], [.39, .55, -60, .9], [.70, .44, 170, 1.05], [.86, .50, -150, .9], [.765, .60, 20, .95], [.445, .635, 15, .85], [.62, .60, -170, 1], [.90, .27, 185, .8], [.52, .33, 150, 1], [.83, .11, -5, .8], [.705, .30, 5, .9]];
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp3 = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

export interface CraneOut { model: Mat4; bones: Float32Array; pos: number[]; screen: { x: number; y: number }; visible: boolean; perched: number }
export interface Fields { composition: boolean; migration: boolean; return: boolean }

export class FlockController {
  readonly sim = new Flock(DEFAULT_PARAMS, 20260929);
  private prevP: Float64Array; private prevV: Float64Array; private acc = 0;
  timeScale: number = TS;                                         // display seconds per model second
  private modelT = 0; private ringedFor = 0; private goneAt = -1; private lastClickAt = -1e9;
  cBase = params.control.c_base_day; D = 0;
  phase: FlockPhase = 'mill';
  fields: Fields = { composition: false, migration: false, return: false };
  // online metrics
  private series: Array<[number, number]> = []; private sampleAcc = 0; private h1Acc = 0;
  lambda = NaN; lambdaArg = 0; tau = params.metrics.tau_rel_model_s * TS; h1 = 0; order = { op: 0, axisRot: 0, escape: 0 };
  // per-crane display state
  private wing = Array.from({ length: N }, (_, i) => ({ ph: i * 1.7, amp: 0, on: i % 3 === 0, t: 1 + (i % 5) * 0.8, heading: [1, 0, 0], bank: 0 }));
  readonly out: CraneOut[] = Array.from({ length: N }, () => ({ model: new Float32Array(16), bones: new Float32Array(16 * BONES), pos: [0, 0, 0], screen: { x: 0, y: 0 }, visible: true, perched: 0 }));
  private perch = Array.from({ length: N }, () => 0);            // 0 = flying, 1 = perched (ridge)

  constructor() {
    for (let i = 0; i < 400; i++) this.sim.step(1.5);             // warm start: settle into a torus (cold start = 归来)
    this.prevP = Float64Array.from(this.sim.p); this.prevV = Float64Array.from(this.sim.v);
  }

  get c() { return this.cBase + this.D; }

  /** A click on the sky: a real perturbation of the nearest cranes, and load on the control parameter. */
  click(sx: number, sy: number, collapseAllowed: boolean): number {
    let best = 0, bd = Infinity;
    this.out.forEach((o, i) => { const d = Math.hypot(o.screen.x - sx, o.screen.y - sy); if (d < bd) { bd = d; best = i; } });
    if (this.phase === 'mill' || this.phase === 'near') this.sim.perturb(best, 6, 0.4);
    if (collapseAllowed) this.D += params.control.click_delta;
    this.lastClickAt = this.time;
    return best;
  }

  recall() {
    if (this.phase !== 'gone' && this.phase !== 'departing') return;
    const nw = WindowCamera.azDir(315, 0);
    this.sim.reseedFar([nw[0], 0, nw[2]], 60);
    this.prevP = Float64Array.from(this.sim.p); this.prevV = Float64Array.from(this.sim.v);
    this.sim.field = null; this.sim.returnPull = 1.2; this.D = 0; this.ringedFor = 0;
    this.fields = { ...this.fields, migration: false, return: true }; this.phase = 'returning';
  }

  update(dtReal: number, cam: WindowCamera, o: { collapseAllowed: boolean; perchRidge: boolean; paintW: number; mastW: number; sunAlt: number; musicClarity: number }) {
    // control parameter: clicks decay; while departure is not allowed (止 / away) c is held below c+.
    this.D *= Math.exp(-dtReal / params.control.click_decay_display_s);
    const c = o.collapseAllowed ? this.c : Math.min(this.c, params.control.c_mill_max);
    // advance the sim in model time. Display runs TS× slower while soaring, and only 1.5× slower while the flock
    // is crossing c+, departing or returning (migrating flight is faster; escape takes ~50–60 model s).
    const transit = (o.collapseAllowed && c > params.control.c_plus) || this.phase === 'departing' || this.phase === 'returning';
    this.timeScale += ((transit ? params.display.time_scale_transit : TS) - this.timeScale) * Math.min(1, dtReal / 3);
    this.acc += dtReal / this.timeScale;
    while (this.acc >= this.sim.P.tau) {
      this.prevP.set(this.sim.p); this.prevV.set(this.sim.v);
      // returning: the flock arrives polarised (collective memory); the return field holds it in the thermal with
      // c = 0.5 until it has closed into a ring again (disclosed in the develop layer)
      this.sim.step(this.phase === 'returning' ? 0.5 : c); this.modelT += this.sim.P.tau; this.acc -= this.sim.P.tau;
      if (this.phase === 'returning') { const q = this.sim.order(); this.ringedFor = q.axisRot > 0.6 && q.escape < 5 ? this.ringedFor + this.sim.P.tau : 0; }
      else if (this.sim.swirl > 0) this.sim.swirl *= Math.exp(-this.sim.P.tau / 8);   // the return field fades, it does not snap off
    }
    const a = this.acc / this.sim.P.tau;
    // phases and fields
    const ord = this.order = this.sim.order();
    if (this.phase === 'returning') {
      const inside = ord.escape < params.model.r_th;
      this.sim.returnPull = inside ? 0.3 : 1.2; this.sim.swirl = inside ? 0.8 : 0;
      if (this.ringedFor >= 10) { this.sim.returnPull = 0; this.phase = 'mill'; }
    }
    else if (this.phase === 'mill' || this.phase === 'near') {
      if (ord.escape > params.model.r_th) {
        const nw = WindowCamera.azDir(315, 0.3);
        this.sim.field = { dir: [nw[0], nw[1], nw[2]], w: 0.6 }; this.fields.migration = true; this.phase = 'departing';
      } else this.phase = ord.axisRot > 0.5 && c <= params.control.c_mill_max + 0.5 ? 'mill' : 'near';
    }
    this.fields.return = this.phase === 'returning' || this.sim.swirl > 0.05;
    if (this.phase !== 'returning' && this.sim.swirl <= 0.05) this.sim.swirl = 0;
    if (this.phase === 'departing' && this.out.every(x => !x.visible) && ord.escape > 40) { this.phase = 'gone'; this.goneAt = this.time; }
    // return by day: 90 s after the flock has gone and 90 s after the last click; at night only once morning comes
    if (this.phase === 'gone' && o.sunAlt > 5 && this.cBase <= params.control.c_mill_max && this.time - this.goneAt >= 90 && this.time - this.lastClickAt >= 90) this.recall();
    this.fields.composition = o.paintW > 0.01 || o.mastW > 0.01;
    // metrics (dial): sampled at the P1-calibrated interval, only while measurement is valid
    this.sampleAcc += dtReal / this.timeScale; this.h1Acc += dtReal;
    if (this.sampleAcc >= params.metrics.var_dt_model_s) {
      this.sampleAcc = 0; this.series.push([ord.op, ord.axisRot]);
      const maxLen = Math.round(params.metrics.var_window_model_s / params.metrics.var_dt_model_s);
      if (this.series.length > maxLen) this.series.shift();
      const e = var1Eig(this.series);
      if (Number.isFinite(e.mag)) { this.lambda = e.mag; this.lambdaArg = e.arg; this.tau = tauHat(e.mag, params.metrics.var_dt_model_s) * TS; }
    }
    if (this.h1Acc > 1) { this.h1Acc = 0; this.h1 = h1Persistence(Array.from({ length: N }, (_, i) => [this.sim.p[i * 3], this.sim.p[i * 3 + 2]] as [number, number])).length; }
    // perching for 止 / away: staggered, one after another (landing 0.35 s apart, take-off 0.22 s apart)
    this.time += dtReal;
    const target = o.perchRidge ? 1 : 0;
    if (target !== this.perchTarget) { this.perchTarget = target; this.perchT0 = this.time; this.perchFrom = [...this.perch]; }
    for (let i = 0; i < N; i++) {
      const delay = target ? i * 0.35 : (N - 1 - i) * 0.22, u = Math.min(1, Math.max(0, (this.time - this.perchT0 - delay) / 3));
      this.perch[i] = this.perchFrom[i] + (target - this.perchFrom[i]) * u;
    }
    this.pose(dtReal, a, cam, o);
  }

  time = 0; private perchTarget = 0; private perchT0 = 0; private perchFrom = Array.from({ length: N }, () => 0);

  private pose(dt: number, a: number, cam: WindowCamera, o: { paintW: number; mastW: number; musicClarity: number }) {
    const W = cam.w, H = cam.h, pp = perchPoints();
    const K = o.musicClarity;
    let sx = 0, sy = 0, nf = 0; for (const w of this.wing) if (w.amp > 0.2) { sx += Math.cos(w.ph); sy += Math.sin(w.ph); nf++; }
    const rK = nf ? Math.hypot(sx, sy) / nf : 0, psi = Math.atan2(sy, sx);
    for (let i = 0; i < N; i++) {
      const ix = i * 3, w = this.wing[i], out = this.out[i];
      const mp = [this.prevP[ix] + (this.sim.p[ix] - this.prevP[ix]) * a, this.prevP[ix + 1] + (this.sim.p[ix + 1] - this.prevP[ix + 1]) * a, this.prevP[ix + 2] + (this.sim.p[ix + 2] - this.prevP[ix + 2]) * a];
      let pos = [mp[0] * M2W, CENTER_Y + mp[1] * M2W, AXIS_Z + mp[2] * M2W];
      const v = norm([this.prevV[ix] + (this.sim.v[ix] - this.prevV[ix]) * a, (this.prevV[ix + 1] + (this.sim.v[ix + 1] - this.prevV[ix + 1]) * a) * 0.3, this.prevV[ix + 2] + (this.sim.v[ix + 2] - this.prevV[ix + 2]) * a]);
      // bank from the turn rate (stylised ×8 so it reads at wallpaper scale)
      const turn = Math.atan2(w.heading[0] * v[2] - w.heading[2] * v[0], w.heading[0] * v[0] + w.heading[2] * v[2]) / Math.max(dt, 1e-3);
      w.bank += (Math.max(-0.5, Math.min(0.5, -turn * 1.6)) - w.bank) * Math.min(1, dt * 2); w.heading = v;
      let heading = v, stand = 0, glide = 0, up = [0, 1, 0];
      // composition field (moment ①): 18 cranes to the painting, 2 to the mast tops
      if (i >= 2 && o.paintW > 0) {
        const d0 = (i % 5) * 0.03, wt = sstep(d0, 0.85 + d0, o.paintW), t = PAINT[i - 2];
        const tp = cam.unprojectToPlane(t[0] * W, t[1] * H), ang = (t[2] * Math.PI) / 180, pitch = Math.PI / 4;
        // Pose in camera space, as the painting shows them: body along the painted angle, belly to the viewer,
        // wings open across the picture. (Screen y points down, hence −sin.)
        const paintHeading = [Math.cos(ang), -Math.sin(ang) * Math.cos(pitch), -Math.sin(ang) * Math.sin(pitch)];
        pos = lerp3(pos, tp, wt); heading = norm(lerp3(heading, paintHeading, wt)); glide = wt;
        up = norm(lerp3(up, norm(tp), wt));                               // bird-up points away from the camera
      }
      if (i < 2 && o.mastW > 0) {
        const m = pp.masts[i], tp = cam.unprojectToPlane(m[0] * W, m[1] * H), wt = sstep(0, 1, o.mastW);
        pos = lerp3(pos, tp, wt); heading = norm(lerp3(heading, [i === 0 ? 1 : -1, 0, 0.001], wt)); stand = sstep(0.7, 1, wt);
      }
      if (this.perch[i] > 0) {
        const r = pp.ridge[i], tp = cam.unprojectToPlane(r[0] * W, r[1] * H), wt = sstep(0, 1, this.perch[i]);
        pos = lerp3(pos, tp, wt); heading = norm(lerp3(heading, [i % 3 === 0 ? -1 : 1, 0, 0.001], wt)); stand = Math.max(stand, sstep(0.7, 1, wt));
      }
      // wingbeats: glide bouts (~70% of the time), Kuramoto coupling from music, forced flapping when departing
      w.t -= dt; if (w.t <= 0) { w.on = !w.on; w.t = w.on ? 1.2 + (i % 4) * 0.6 : (3 + (i % 7) * 0.9) * (1 - 0.5 * K); }
      const flapT = (this.phase === 'departing' || this.phase === 'returning') ? 1 : (w.on ? 1 : 0) * (1 - glide) * (1 - stand);
      w.amp += (flapT - w.amp) * Math.min(1, dt * 2.5);
      let om = WINGBEAT_HZ * 2 * Math.PI; if (K > 0.05 && rK < 0.8) om += K * 5 * rK * Math.sin(psi - w.ph);
      if (w.amp > 0.03) w.ph += om * dt; else w.ph = w.ph % (2 * Math.PI) * (1 - Math.min(1, dt * 2));
      const placed = [pos[0], pos[1] + FOOT_DROP * stand, pos[2]];          // standing birds rest their feet on the perch
      frame(placed, heading, up).forEach((x, k) => (out.model[k] = k < 12 && k % 4 !== 3 ? x * BIRD_SCALE : x));
      poseBones({ flap: w.ph, amp: w.amp * (1 - stand), bank: w.bank * (1 - stand) * (1 - glide * 0.5), pitch: stand ? -0.12 : 0.03, fold: stand, legsDown: stand }, out.bones);
      out.pos = pos; out.perched = stand;
      const s = cam.project(pos[0], pos[1], pos[2]);
      out.screen = { x: s.x, y: s.y };
      out.visible = s.w > 0 && s.x > -0.05 * W && s.x < 1.05 * W && s.y > -0.08 * H && s.y < 1.02 * H;
    }
  }

  /** Measurement is valid only with ≥16 cranes flying in the flock (design plan §5.4). */
  metricsValid(): boolean { return this.perch.filter(p => p < 0.5).length >= params.metrics.min_flying_for_measure && (this.phase === 'mill' || this.phase === 'near'); }
}
