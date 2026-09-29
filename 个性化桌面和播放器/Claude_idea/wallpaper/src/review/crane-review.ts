// P1 review page: the crane sample (hard gate). Three views: a turntable hero, an 18-cell matrix
// (64/128 px × glide/flap/bank × day/dusk/night), and 20 cranes driven by the real Couzin sim at wallpaper scale.
import { buildCrane, poseBones, Pose } from '../crane/rig';
import { CraneRenderer, Light } from '../crane/renderer';
import { frame, ident, lookAt, mul, perspective, rotY } from '../gl/mat4';
import { Flock } from '../sim/flock3d';

const WINGBEAT_HZ = 2.6;   // pending verification (Pennycuick allometry gives ~3 Hz; see P1 report)
type LightName = 'day' | 'dusk' | 'night';
const LIGHTS: Record<LightName, Light & { sky: [string, string]; ink: [number, number, number, number]; label: string }> = {
  day: { label: '昼', keyDir: norm3([0.3, 0.85, 0.4]), keyCol: [0.35, 0.34, 0.32], ambTop: [0.86, 0.9, 0.92], ambBottom: [0.9, 0.92, 0.92], flood: [0, 0, 0], sky: ['#2F6682', '#6E9BA2'], ink: [0.114, 0.137, 0.153, 0.85] },
  dusk: { label: '昏', keyDir: norm3([0.95, -0.02, 0.3]), keyCol: [0.75, 0.46, 0.2], ambTop: [0.62, 0.62, 0.7], ambBottom: [0.7, 0.62, 0.58], flood: [0, 0, 0], sky: ['#3A4E6A', '#C79A6B'], ink: [0.114, 0.137, 0.153, 0.85] },
  night: { label: '夜', keyDir: norm3([-0.3, 0.9, 0.2]), keyCol: [0.12, 0.14, 0.18], ambTop: [0.3, 0.34, 0.4], ambBottom: [0.26, 0.28, 0.32], flood: [0.55, 0.38, 0.2], sky: ['#0E1824', '#1C2E44'], ink: [0.04, 0.05, 0.06, 0.9] },
};
function norm3(v: number[]): [number, number, number] { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; }

const POSES: Record<string, (t: number) => Pose> = {
  glide: () => ({ flap: 0, amp: 0, bank: 0, pitch: 0.04, fold: 0, legsDown: 0 }),
  flap: t => ({ flap: t * WINGBEAT_HZ * 2 * Math.PI, amp: 1, bank: 0, pitch: 0.02, fold: 0, legsDown: 0 }),
  bank: t => ({ flap: t * WINGBEAT_HZ * 2 * Math.PI, amp: 0.25, bank: 0.5, pitch: 0.05, fold: 0, legsDown: 0 }),
  stand: t => ({ flap: 0, amp: 0, bank: 0, pitch: -0.12 + 0.02 * Math.sin(t * 0.7), fold: 1, legsDown: 1 }),
};
const POSE_ZH: Record<string, string> = { glide: '滑翔', flap: '振翅', bank: '侧倾', stand: '站立' };

// ---------- page ----------
document.title = '鹤样片 · P1';
document.body.innerHTML = `
<style>
  :root { --bg:#DCE3DE; --ink:#1D2327; --muted:#55656A; --bronze:#7C6840; --rule:rgba(29,35,39,.16); --panel:#EDF1EC; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0E151A; --ink:#E3E9E6; --muted:#93A3A6; --bronze:#BFA170; --rule:rgba(227,233,230,.13); --panel:#152029; color-scheme: dark; } }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:"Noto Serif SC","Songti SC","SimSun",serif; }
  .wrap { max-width:1280px; margin:0 auto; padding:28px clamp(16px,3vw,40px) 60px; display:grid; gap:26px; }
  h1 { margin:0; font-size:34px; letter-spacing:.08em; } h2 { margin:0 0 10px; font-size:19px; letter-spacing:.1em; }
  p { margin:.5em 0; line-height:1.85; max-width:70ch; } .muted { color:var(--muted); font-size:14px; }
  .bar { display:flex; flex-wrap:wrap; gap:8px; margin:8px 0 12px; }
  button { font:inherit; font-size:13.5px; border:1px solid var(--rule); background:transparent; color:var(--ink); border-radius:999px; padding:5px 13px; cursor:pointer; }
  button[aria-pressed="true"] { border-color:var(--bronze); background:var(--panel); }
  .hero { position:relative; width:min(100%,520px); aspect-ratio:1; border-radius:4px; overflow:hidden; touch-action:none; cursor:grab; }
  .grid { position:relative; display:grid; grid-template-columns:repeat(auto-fill,minmax(150px,1fr)); gap:6px; }
  .cell { position:relative; aspect-ratio:1; border-radius:3px; display:grid; place-items:center; }
  .cell span { position:absolute; left:6px; top:4px; font-size:11.5px; color:rgba(238,241,236,.8); font-family:Consolas,monospace; }
  .flock { position:relative; width:100%; aspect-ratio:16/10; border-radius:4px; overflow:hidden; }
  canvas.gl { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:2; }
  .size64 { width:64px; height:64px; } .size128 { width:128px; height:128px; }
  .box { outline:1px dashed rgba(238,241,236,.25); }
  .row-label { grid-column:1/-1; font-size:13px; color:var(--muted); margin-top:6px; }
</style>
<div class="wrap">
  <header><h1>鹤样片 · P1 闸门</h1>
    <p>这是正式版的丹顶鹤：程序化 3D 网格、12 根骨骼、工笔渲染（平涂 + 柔光 + 按形体分块的白描墨线）。请判断两件事：<b>像不像《瑞鹤图》里的鹤</b>，以及<b>在 64 px 的真实尺寸下还读不读得出来</b>。</p>
    <p class="muted">生物学：翼尖（初级飞羽）白，内侧后缘（次级、三级飞羽）黑，颈黑，丹顶为裸皮，喙橄榄灰，飞行时颈伸直、腿后伸。翼拍频率暂取 ${WINGBEAT_HZ} Hz（待核：按 Pennycuick 鸟类翼拍异速公式估算约 3 Hz，尚无丹顶鹤实测来源）。对照原作：《瑞鹤图》（辽宁省博物馆藏，公版）可在维基共享资源查看。</p>
  </header>
  <section><h2>一 · 转台</h2><div class="bar" id="heroPose"></div><div class="bar" id="heroLight"></div>
    <div class="hero" id="hero"><canvas class="gl" id="cvHero"></canvas></div><p class="muted">拖动旋转。视角默认是壁纸里的仰视（从下方约 50° 看）。</p></section>
  <section><h2>二 · 真实尺寸对照</h2><p class="muted">虚线框是鹤在内屏上实际占用的像素：远处约 64 px，近处约 128 px（按 2560×1600、150% 缩放下的物理像素）。</p>
    <div class="grid" id="grid"><canvas class="gl" id="cvGrid"></canvas></div></section>
  <section><h2>三 · 二十只，真实模拟</h2><div class="bar" id="flockBar"></div>
    <div class="flock" id="flock"><canvas id="cvSky" style="position:absolute;inset:0;width:100%;height:100%"></canvas><canvas class="gl" id="cvFlock"></canvas></div>
    <p class="muted" id="flockNote"></p></section>
</div>`;

const mesh = buildCrane();
const dpr = Math.min(2, devicePixelRatio || 1);
function glFor(id: string) {
  const cv = document.getElementById(id) as HTMLCanvasElement;
  const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) throw new Error('WebGL2 unavailable');
  return { cv, gl, r: new CraneRenderer(gl, mesh) };
}
function fit(cv: HTMLCanvasElement) { const b = cv.getBoundingClientRect(); const w = Math.max(2, Math.round(b.width * dpr)), h = Math.max(2, Math.round(b.height * dpr)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } return { w, h }; }
function buttons(host: string, items: [string, string][], init: string, on: (v: string) => void) {
  const el = document.getElementById(host)!; let cur = init;
  for (const [v, label] of items) { const b = document.createElement('button'); b.textContent = label; b.setAttribute('aria-pressed', String(v === init));
    b.onclick = () => { cur = v; el.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); on(v); }; el.appendChild(b); }
  return () => cur;
}
/** Camera below the bird looking up at elevation `el`, from azimuth `az`, at distance d. */
function camBelow(d: number, el: number, az: number) { return [d * Math.cos(el) * Math.cos(az), -d * Math.sin(el), d * Math.cos(el) * Math.sin(az)]; }

// ---------- hero ----------
const hero = glFor('cvHero');
let heroPose = 'glide', heroLight: LightName = 'day', yaw = 0.6, dragging = false, lastX = 0;
buttons('heroPose', [['glide', '滑翔'], ['flap', '振翅'], ['bank', '侧倾'], ['stand', '站立']], heroPose, v => { heroPose = v; });
buttons('heroLight', [['day', '昼'], ['dusk', '昏'], ['night', '夜']], heroLight, v => { heroLight = v as LightName; paintHeroBg(); });
const heroEl = document.getElementById('hero')!;
function paintHeroBg() { const L = LIGHTS[heroLight]; heroEl.style.background = `linear-gradient(180deg, ${L.sky[0]}, ${L.sky[1]})`; }
paintHeroBg();
heroEl.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; heroEl.setPointerCapture(e.pointerId); });
heroEl.addEventListener('pointermove', e => { if (dragging) { yaw += (e.clientX - lastX) * 0.01; lastX = e.clientX; } });
heroEl.addEventListener('pointerup', () => { dragging = false; });

// ---------- grid ----------
const grid = glFor('cvGrid');
const gridEl = document.getElementById('grid')!;
const CELLS: { el: HTMLElement; box: HTMLElement; light: LightName; pose: string; px: number }[] = [];
for (const light of ['day', 'dusk', 'night'] as LightName[]) {
  const lab = document.createElement('div'); lab.className = 'row-label'; lab.textContent = LIGHTS[light].label; gridEl.appendChild(lab);
  for (const px of [64, 128]) for (const pose of ['glide', 'flap', 'bank']) {
    const el = document.createElement('div'); el.className = 'cell'; el.style.background = `linear-gradient(180deg, ${LIGHTS[light].sky[0]}, ${LIGHTS[light].sky[1]})`;
    el.innerHTML = `<span>${px}px · ${POSE_ZH[pose]}</span>`;
    const box = document.createElement('div'); box.className = `box size${px}`; el.appendChild(box); gridEl.appendChild(el);
    CELLS.push({ el, box, light, pose, px });
  }
}

// ---------- flock ----------
const flockGL = glFor('cvFlock');
const sky = document.getElementById('cvSky') as HTMLCanvasElement, sg = sky.getContext('2d')!;
let flockLight: LightName = 'day', crop = false;
buttons('flockBar', [['day', '昼'], ['dusk', '昏'], ['night', '夜'], ['full', '整屏缩略'], ['crop', '1:1 局部']], 'day', v => { if (v === 'full') crop = false; else if (v === 'crop') crop = true; else flockLight = v as LightName; });
const sim = new Flock(undefined, 20260929);
for (let i = 0; i < 400; i++) sim.step(1.5);
const TIME_SCALE = 5, M2W = 5.2;                     // model → display: 5× slower, 5.2 m per body length (torus radius ≈ 24 m)
let prevP = Float64Array.from(sim.p), simAcc = 0;
const flap = Array.from({ length: 20 }, (_, i) => ({ ph: i * 1.3, on: i % 3 === 0, t: 1 + (i % 5), amp: 0 }));

function windowVP(w: number, h: number) {
  const eye = [0, 0, 0];
  const pitch = (45 * Math.PI) / 180, fwd = [0, Math.sin(pitch), -Math.cos(pitch)];
  const view = lookAt(eye, [fwd[0], fwd[1], fwd[2]], [0, 1, 0]);
  const proj = perspective((44 * Math.PI) / 180, w / h, 1, 3000);
  proj[8] = -0.32;                                     // lens shift: tether at 66% of the frame width
  let vp = mul(proj, view);
  if (crop) {                                          // 1:1 device pixels of a 2560×1600 wall around the flock
    const cx = 0.32, cy = 0.2, C = ident(), kk = Math.max(1, 2560 / w);
    C[0] = kk; C[5] = kk; C[12] = -kk * cx; C[13] = -kk * cy;
    vp = mul(C, vp);
  }
  return { vp, eye };
}

// ---------- loop ----------
let t0 = performance.now();
function frameLoop() {
  const t = (performance.now() - t0) / 1000;
  // hero
  { const { w, h } = fit(hero.cv); hero.r.resize(w, h); hero.r.begin(); hero.r.viewport(0, 0, w, h);
    const d = 3.8, eye = heroPose === 'stand' ? [d * Math.cos(yaw), 0.2, d * Math.sin(yaw)] : camBelow(d, 0.87, yaw);
    const vp = mul(perspective(0.62, w / h, 0.1, 50), lookAt(eye, [0.05, heroPose === 'stand' ? -0.2 : 0, 0], [0, 1, 0]));
    hero.r.draw(vp, rotY(0), poseBones(POSES[heroPose](t)), eye, LIGHTS[heroLight], 1); hero.r.finish(LIGHTS[heroLight].ink); }
  // grid
  { const cv = grid.cv, { w, h } = fit(cv), cb = cv.getBoundingClientRect(); grid.r.resize(w, h); grid.r.begin();
    let inst = 1;
    for (const c of CELLS) {
      const b = c.box.getBoundingClientRect(), x = Math.round((b.left - cb.left) * dpr), y = Math.round((cb.bottom - b.bottom) * dpr), s = Math.round(c.px * dpr);
      grid.r.viewport(x, y, s, s);
      const eye = camBelow(6.2, 0.87, 2.3), vp = mul(perspective(0.45, 1, 0.1, 50), lookAt(eye, [0.05, 0, 0], [0, 1, 0]));
      grid.r.draw(vp, rotY(0.5), poseBones(POSES[c.pose](t + inst * 0.13)), eye, LIGHTS[c.light], inst++);
    }
    grid.r.finish([0.114, 0.137, 0.153, 0.85]); }
  // flock
  { const { w, h } = fit(flockGL.cv); fit(sky); flockGL.r.resize(w, h);
    const dt = 1 / 60; simAcc += dt / TIME_SCALE;
    while (simAcc >= sim.P.tau) { prevP = Float64Array.from(sim.p); sim.step(1.5); simAcc -= sim.P.tau; }
    const a = simAcc / sim.P.tau, L = LIGHTS[flockLight], { vp, eye } = windowVP(w, h);
    const g = sg.createLinearGradient(0, 0, 0, sky.height); g.addColorStop(0, L.sky[0]); g.addColorStop(1, L.sky[1]); sg.fillStyle = g; sg.fillRect(0, 0, sky.width, sky.height);
    // tether: world x=0, z=-100, from 58 m up — project two points
    const proj = (x: number, y: number, z: number) => { const c = [0, 0, 0, 0]; for (let r = 0; r < 4; r++) c[r] = vp[r] * x + vp[4 + r] * y + vp[8 + r] * z + vp[12 + r]; return [(c[0] / c[3] * 0.5 + 0.5) * sky.width, (1 - (c[1] / c[3] * 0.5 + 0.5)) * sky.height]; };
    const p0 = proj(0, 58, -100), p1 = proj(0, 600, -100);
    sg.strokeStyle = flockLight === 'night' ? 'rgba(232,183,122,.8)' : 'rgba(42,50,56,.95)'; sg.lineWidth = Math.max(1.2, 3 * sky.width / 2560 * (crop ? 2560 / sky.width : 1)); sg.beginPath(); sg.moveTo(p0[0], p0[1]); sg.lineTo(p1[0], p1[1]); sg.stroke();
    flockGL.r.begin(); flockGL.r.viewport(0, 0, w, h);
    for (let i = 0; i < 20; i++) {
      const ix = i * 3, px = prevP[ix] + (sim.p[ix] - prevP[ix]) * a, py = prevP[ix + 1] + (sim.p[ix + 1] - prevP[ix + 1]) * a, pz = prevP[ix + 2] + (sim.p[ix + 2] - prevP[ix + 2]) * a;
      const pos = [px * M2W, 118 + py * M2W, -100 + pz * M2W], v = [sim.v[ix], sim.v[ix + 1], sim.v[ix + 2]];
      const inward = [-pos[0], 0, -100 - pos[2]], il = Math.hypot(inward[0], inward[2]) || 1;
      const bankSign = Math.sign(v[0] * inward[2] / il - v[2] * inward[0] / il);
      const f = flap[i]; f.t -= dt; if (f.t <= 0) { f.on = !f.on; f.t = f.on ? 1.2 + (i % 4) * 0.6 : 3 + (i % 7) * 0.9; }
      f.amp += ((f.on ? 1 : 0) - f.amp) * Math.min(1, dt * 2.5); f.ph += f.amp > 0.03 ? WINGBEAT_HZ * 2 * Math.PI * dt : 0;
      const model = frame(pos, [v[0], v[1] * 0.3, v[2]], [0, 1, 0]);
      flockGL.r.draw(vp, model, poseBones({ flap: f.ph, amp: f.amp, bank: -0.22 * bankSign, pitch: 0.03, fold: 0, legsDown: 0 }), eye, L, i + 1);
    }
    flockGL.r.finish(L.ink);
    document.getElementById('flockNote')!.textContent = `真实 Couzin 模拟 · c = 1.5 · 时间放慢 ${TIME_SCALE} 倍 · ${crop ? '1:1 局部：这就是鹤在 2560×1600 内屏上的真实像素大小' : '整屏缩略：整幅内屏按比例缩到这个框里'} · 绕轴环流 ${sim.order().axisRot.toFixed(2)}`;
  }
  requestAnimationFrame(frameLoop);
}
requestAnimationFrame(frameLoop);
