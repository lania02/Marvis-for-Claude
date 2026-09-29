// P2/P3 review page: the real window scene in a 16:10 frame, with a controllable clock and an audit
// that fast-forwards 24 h and reads back icon-zone luminance from the rendered pixels.
import { WindowScene, Clock } from '../window/scene';
import { findSunset } from '../astro/ephemeris';

document.title = '内屏 · P2/P3';
document.body.innerHTML = `
<style>
  :root { --bg:#DCE3DE; --ink:#1D2327; --muted:#55656A; --bronze:#7C6840; --rule:rgba(29,35,39,.16); --panel:#EDF1EC; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0E151A; --ink:#E3E9E6; --muted:#93A3A6; --bronze:#BFA170; --rule:rgba(227,233,230,.13); --panel:#152029; color-scheme: dark; } }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:"Noto Serif SC","Songti SC","SimSun",serif; }
  .wrap { max-width:1500px; margin:0 auto; padding:22px clamp(16px,3vw,36px) 48px; display:grid; gap:14px; }
  h1 { margin:0; font-size:28px; letter-spacing:.08em; } p { margin:.3em 0; line-height:1.8; max-width:80ch; } .muted { color:var(--muted); font-size:13.5px; }
  .frame { position:relative; width:100%; aspect-ratio:16/10; background:#0E1824; border:6px solid #1A2126; border-radius:6px; overflow:hidden; }
  .frame canvas { position:absolute; inset:0; width:100%; height:100%; }
  .bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; font-size:13.5px; }
  button { font:inherit; font-size:13px; border:1px solid var(--rule); background:transparent; color:var(--ink); border-radius:999px; padding:5px 12px; cursor:pointer; }
  button[aria-pressed="true"] { border-color:var(--bronze); background:var(--panel); }
  input[type=range] { width:min(420px,60vw); accent-color:var(--bronze); }
  .mono { font-family:Consolas,monospace; font-size:12.5px; color:var(--muted); white-space:pre-wrap; }
</style>
<div class="wrap">
  <h1>内屏 · P2 骨架 + P3 鹤</h1>
  <p class="muted">这是正式渲染器，不是效果图：天空按真实太阳方位，鹤群是 Couzin 模拟（P1 参数），日落编排由时钟确定性推导。点天空＝真实扰动（恢复环按在线估计的 τ̂ 闭合）；连点五下会越过 c₊；点单位圆开关显影；点生态舱看蛙。</p>
  <div class="bar"><span>时刻</span><input id="t" type="range" min="0" max="1439" step="1"><span id="tl" class="mono"></span>
    <button data-r="1" aria-pressed="true">1×</button><button data-r="60">60×</button><button data-r="600">600×</button></div>
  <div class="bar" id="presets"></div>
  <div class="bar"><button id="focus">专注「止」</button><button id="dev">显影</button><button id="icons">桌面图标</button><button id="recall">召回</button><button id="climb">发射攀爬舱</button><button id="audit">审计：24 h 图标区亮度</button></div>
  <div class="frame" id="frame"><canvas id="gl"></canvas><canvas id="ov"></canvas></div>
  <div class="mono" id="stat"></div>
</div>`;

// Controllable clock: displayed time = base + (real elapsed) × rate.
const clk = { base: Date.UTC(2026, 8, 29, 2, 30), real0: performance.now(), rate: 1 };
const clock: Clock = { now: () => clk.base + (performance.now() - clk.real0) * clk.rate };
const setTime = (ms: number) => { clk.base = ms; clk.real0 = performance.now(); };
const setRate = (r: number) => { setTime(clock.now()); clk.rate = r; };
const DAY0 = Date.UTC(2026, 8, 29) - 8 * 3600e3;

const cv = document.getElementById('gl') as HTMLCanvasElement, ov = document.getElementById('ov') as HTMLCanvasElement;
const gl = cv.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })!;
const scene = new WindowScene(gl, ov.getContext('2d')!, clock, null);
scene.agents = [0.7, 0, 0.8, 0, 0, 0.6, 'dan', 0, 0.5, 0, 0.75, 0];   // sample lights for review only
const dpr = Math.min(2, devicePixelRatio || 1);
function fit() { const b = cv.getBoundingClientRect(), w = Math.round(b.width * dpr), h = Math.round(b.height * dpr); if (cv.width !== w || cv.height !== h) { cv.width = ov.width = w; cv.height = ov.height = h; scene.resize(w, h); } }
new ResizeObserver(fit).observe(document.getElementById('frame')!); fit();
const frameEl = document.getElementById('frame')!;
const toPx = (e: MouseEvent) => { const b = frameEl.getBoundingClientRect(); return [(e.clientX - b.left) * dpr, (e.clientY - b.top) * dpr] as const; };
let down: { x: number; y: number; t: number } | null = null;
frameEl.addEventListener('mousedown', e => { const [x, y] = toPx(e); down = { x, y, t: performance.now() }; scene.input('down', x, y); });
frameEl.addEventListener('mouseup', e => { const [x, y] = toPx(e); if (down && performance.now() - down.t < 300 && Math.hypot(x - down.x, y - down.y) < 8 * dpr) scene.input('click', x, y); down = null; });

const slider = document.getElementById('t') as HTMLInputElement;
slider.oninput = () => setTime(DAY0 + +slider.value * 60000);
document.querySelectorAll<HTMLButtonElement>('[data-r]').forEach(b => b.onclick = () => { setRate(+b.dataset.r!); document.querySelectorAll('[data-r]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
const sunset = findSunset(DAY0 + 16 * 3600e3, DAY0 + 21 * 3600e3);
const presets: [string, () => void][] = [
  ['昼 10:30', () => setTime(DAY0 + 630 * 60000)],
  ['日落前 90 s（看上元次夕）', () => setTime(sunset - 90e3)],
  ['日落后 20 s', () => setTime(sunset + 20e3)],
  ['夜 22:00', () => setTime(DAY0 + 1320 * 60000)],
  ['连点五下推过临界', () => { for (let k = 0; k < 6; k++) scene.input('click', cv.width * (0.55 + k * 0.03), cv.height * 0.35); }],
];
const pb = document.getElementById('presets')!;
for (const [label, fn] of presets) { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; pb.appendChild(b); }
const toggle = (id: string, get: () => boolean, set: (v: boolean) => void) => { const b = document.getElementById(id)!; b.onclick = () => { set(!get()); b.setAttribute('aria-pressed', String(get())); }; };
toggle('focus', () => scene.focus, v => (scene.focus = v));
toggle('dev', () => scene.develop, v => (scene.develop = v));
toggle('icons', () => scene.icons, v => (scene.icons = v));
document.getElementById('recall')!.onclick = () => scene.flock.recall();
document.getElementById('climb')!.onclick = () => scene.launchClimber();

// Audit (P2 acceptance): step through 24 h in 10-min increments and read back the icon-zone pixels.
async function audit() {
  const out: string[] = []; let maxY = 0, worst = '';
  const toLin = (c: number) => Math.pow(c / 255, 2.2);
  const saved = { ...clk };
  for (let m = 0; m < 1440; m += 10) {
    setTime(DAY0 + m * 60000); clk.rate = 0; scene.update(0.016); scene.render();
    const W = cv.width, H = cv.height, zoneW = Math.floor(W * 0.26), px = new Uint8Array(zoneW * 4 * 8);
    let y = 0;
    for (let row = 0; row < 8; row++) {
      gl.readPixels(0, Math.floor((row + 0.5) * H / 8), zoneW, 1, gl.RGBA, gl.UNSIGNED_BYTE, px.subarray(row * zoneW * 4, (row + 1) * zoneW * 4));
    }
    for (let i = 0; i < px.length; i += 4) y = Math.max(y, 0.2126 * toLin(px[i]) + 0.7152 * toLin(px[i + 1]) + 0.0722 * toLin(px[i + 2]));
    if (y > maxY) { maxY = y; worst = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  }
  Object.assign(clk, saved, { real0: performance.now() });
  out.push(`图标区最大相对亮度 Y = ${maxY.toFixed(3)}（出现在 ${worst}）· 判据 ≤ 0.18 · ${maxY <= 0.18 ? '通过' : '不通过'}`);
  (window as unknown as { __audit: unknown }).__audit = { maxY, worst };
  auditText = out.join('\n');
}
let auditText = '';
document.getElementById('audit')!.onclick = () => { void audit(); };
(window as unknown as { __scene: unknown; __audit_run: unknown }).__scene = scene;
(window as unknown as { __audit_run: unknown }).__audit_run = audit;

// GPU timing when available (debug readout only).
const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2') as null | { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
let gpuMs = NaN; const queries: WebGLQuery[] = [];
let last = performance.now(), frames = 0, fpsT = performance.now(), fps = 0, cpuMs = 0;
function loop() {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  const q = tq ? gl.createQuery() : null; if (q && tq) gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
  const c0 = performance.now(); scene.update(dt); scene.render(); cpuMs = cpuMs * 0.9 + (performance.now() - c0) * 0.1;
  if (q && tq) { gl.endQuery(tq.TIME_ELAPSED_EXT); queries.push(q); }
  while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) { const qq = queries.shift()!; if (!gl.getParameter(tq!.GPU_DISJOINT_EXT)) gpuMs = gpuMs !== gpuMs ? gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6 : gpuMs * 0.9 + gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6 * 0.1; gl.deleteQuery(qq); }
  frames++; if (now - fpsT > 1000) { fps = frames * 1000 / (now - fpsT); frames = 0; fpsT = now; }
  const d = new Date(clock.now() + 8 * 3600e3), f = scene.flock;
  const hh = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')}`;
  document.getElementById('tl')!.textContent = hh + ' CST';
  if (document.activeElement !== slider) slider.value = String(d.getUTCHours() * 60 + d.getUTCMinutes());
  document.getElementById('stat')!.textContent =
    `太阳高度 ${scene.sky.sunAlt.toFixed(2)}° · 鹤群相 ${f.phase} · c ${f.c.toFixed(2)} · O_r ${f.order.axisRot.toFixed(2)} · |λ̂| ${Number.isFinite(f.lambda) ? f.lambda.toFixed(2) : '—'} · τ̂ ${Number.isFinite(f.tau) ? f.tau.toFixed(1) : '∞'} s · H1 ${f.h1.toFixed(2)}\n` +
    `帧率 ${fps.toFixed(0)} · 场景 CPU ${cpuMs.toFixed(2)} ms · GPU ${Number.isFinite(gpuMs) ? gpuMs.toFixed(2) + ' ms' : '（无计时扩展）'} · 画布 ${cv.width}×${cv.height}\n` + auditText;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
