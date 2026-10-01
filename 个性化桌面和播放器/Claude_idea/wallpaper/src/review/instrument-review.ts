// P5 review page: the real instrument scene (外屏「仪」) in a 16:9 frame, with a controllable clock.
import { InstrumentScene } from '../instrument/scene';
import type { Clock } from '../window/scene';
import { findSunset, skyAt } from '../astro/ephemeris';
import { zenithEclipse } from '../astro/geo';
import { lodgeOf, catalogAt } from '../astro/catalog';

document.title = '外屏 · P5';
// Content goes into its own container: the page's <title>/<style>/@font-face may live in <body> when published.
const app = document.createElement('div'); (document.body ?? document.documentElement).appendChild(app);
app.innerHTML = `
<style>
  /* layout: one column — title, controls, the 16:9 instrument, readouts. Celadon ground, bronze accent. */
  :root { --bg:#DCE3DE; --ink:#1D2327; --muted:#55656A; --bronze:#7C6840; --rule:rgba(29,35,39,.16); --panel:#EDF1EC; --bezel:#1A2126; --screen:#101B22; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#0E151A; --ink:#E3E9E6; --muted:#93A3A6; --bronze:#BFA170; --rule:rgba(227,233,230,.13); --panel:#152029; color-scheme: dark; } }
  :root[data-theme="dark"] { --bg:#0E151A; --ink:#E3E9E6; --muted:#93A3A6; --bronze:#BFA170; --rule:rgba(227,233,230,.13); --panel:#152029; color-scheme: dark; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:"Noto Serif SC","Songti SC","SimSun",serif; }
  .wrap { max-width:1500px; margin:0 auto; padding:22px clamp(16px,3vw,36px) 48px; display:grid; gap:14px; }
  h1 { margin:0; font-size:28px; letter-spacing:.08em; } p { margin:.3em 0; line-height:1.8; max-width:84ch; } .muted { color:var(--muted); font-size:13.5px; }
  .frame { position:relative; width:100%; max-width:100%; aspect-ratio:16/9; background:var(--screen); border:6px solid var(--bezel); border-radius:6px; overflow:hidden; cursor:crosshair; }
  .frame canvas { position:absolute; inset:0; width:100%; height:100%; }
  .bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; font-size:13.5px; }
  button:focus-visible { outline:2px solid var(--bronze); outline-offset:2px; }
  button { font:inherit; font-size:13px; border:1px solid var(--rule); background:transparent; color:var(--ink); border-radius:999px; padding:5px 12px; cursor:pointer; }
  button[aria-pressed="true"] { border-color:var(--bronze); background:var(--panel); }
  input[type=range] { width:min(420px,60vw); accent-color:var(--bronze); }
  .mono { font-family:Consolas,monospace; font-size:12.5px; color:var(--muted); white-space:pre-wrap; }
</style>
<div class="wrap">
  <h1>外屏「仪」· P5</h1>
  <p class="muted">这是正式渲染器：一面瓷质浑象鼓，按站点（0°、104°E）的真实天象转动。星位来自 Yale 亮星表并做了岁差；月亮用 Meeus 第 47 章并做了站心视差；鼓面光照就是真实太阳的方向（夜里换成值守室的台灯）。点星、站链、日、月、宿带、子午环、印都会出标签。</p>
  <div class="bar"><span>时刻</span><input id="t" type="range" min="0" max="1439" step="1"><span id="tl" class="mono"></span>
    <button data-r="1" aria-pressed="true">1×</button><button data-r="60">60×</button><button data-r="600">600×</button><button data-r="3600">3600×</button></div>
  <div class="bar" id="presets"></div>
  <div class="bar"><button id="seal">钤一方测试印</button></div>
  <div class="frame" id="frame"><canvas id="gl"></canvas><canvas id="ov"></canvas></div>
  <div class="mono" id="stat"></div>
</div>`;

// Shot mode for headless full-resolution captures: #shot&t=2026-10-01T10:30&click=x,y&seal=1 (time in CST, frozen).
const shot = new URLSearchParams(location.hash.slice(1));
if (shot.has('shot')) {
  app.innerHTML = `<style>body{margin:0;overflow:hidden;background:#000}.frame{position:fixed;inset:0}.frame canvas{position:absolute;inset:0;width:100%;height:100%}.hide{display:none}</style>
  <div class="frame" id="frame"><canvas id="gl"></canvas><canvas id="ov"></canvas></div><div class="hide"><input id="t" type="range"><span id="tl"></span><div id="presets"></div><button id="seal"></button><div id="stat"></div></div>`;
}
if (shot.has('shot')) addEventListener('error', e => document.body.insertAdjacentHTML('beforeend', `<pre style="position:fixed;left:0;top:0;z-index:9;color:#c00;background:#fff;font:18px monospace">${e.message} @${e.lineno}:${e.colno}</pre>`));
const clk = { base: Date.UTC(2026, 9, 1, 2, 30), real0: performance.now(), rate: 1 };
if (shot.has('t')) { const [d, hm] = shot.get('t')!.split('T'), [y, mo, da] = d.split('-').map(Number), [h, mi] = hm.split(':').map(Number); clk.base = Date.UTC(y, mo - 1, da, h - 8, mi); clk.rate = 0; }
const clock: Clock = { now: () => clk.base + (performance.now() - clk.real0) * clk.rate };
const setTime = (ms: number) => { clk.base = ms; clk.real0 = performance.now(); };
const setRate = (r: number) => { setTime(clock.now()); clk.rate = r; };
const DAY0 = Date.UTC(2026, 9, 1) - 8 * 3600e3;

const cv = document.getElementById('gl') as HTMLCanvasElement, ov = document.getElementById('ov') as HTMLCanvasElement;
const gl = cv.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })!;
const scene = new InstrumentScene(gl, ov.getContext('2d')!, clock);
// fonts may arrive after the first frame (viewers without Noto Serif SC installed): redraw once they are in
Promise.all([document.fonts?.load('italic 16px "Crimson Pro"'), document.fonts?.load('600 16px "Noto Serif SC"')]).then(() => scene.invalidate()).catch(() => undefined);
const dpr = Math.min(2, devicePixelRatio || 1);
function fit() { const b = cv.getBoundingClientRect(), w = Math.round(b.width * dpr), h = Math.round(b.height * dpr); if (cv.width !== w || cv.height !== h) { cv.width = ov.width = w; cv.height = ov.height = h; scene.resize(w, h); } }
new ResizeObserver(fit).observe(document.getElementById('frame')!); fit();
const frameEl = document.getElementById('frame')!;
const toPx = (e: MouseEvent) => { const b = frameEl.getBoundingClientRect(); return [(e.clientX - b.left) * dpr, (e.clientY - b.top) * dpr] as const; };
let down: { x: number; y: number; t: number } | null = null;
frameEl.addEventListener('mousedown', e => { const [x, y] = toPx(e); down = { x, y, t: performance.now() }; });
frameEl.addEventListener('mouseup', e => { const [x, y] = toPx(e); if (down && performance.now() - down.t < 400 && Math.hypot(x - down.x, y - down.y) < 8 * dpr) scene.input('click', x, y); down = null; });

const slider = document.getElementById('t') as HTMLInputElement;
slider.oninput = () => setTime(DAY0 + +slider.value * 60000);
document.querySelectorAll<HTMLButtonElement>('[data-r]').forEach(b => b.onclick = () => { setRate(+b.dataset.r!); document.querySelectorAll('[data-r]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
const sunset = findSunset(DAY0 + 16 * 3600e3, DAY0 + 21 * 3600e3);
const ecl = zenithEclipse(DAY0 + 24.9 * 3600e3, skyAt);
let fullMoon = DAY0; { let best = 0; for (let t = DAY0; t < DAY0 + 32 * 86400e3; t += 3600e3) { const k = skyAt(t).illum; if (k > best) { best = k; fullMoon = t; } } }
const fmNight = Math.floor((fullMoon + 8 * 3600e3) / 86400e3) * 86400e3 - 8 * 3600e3 + 22 * 3600e3;
const presets: [string, () => void][] = [
  ['昼 10:30', () => setTime(DAY0 + 630 * 60000)],
  ['午后 15:30', () => setTime(DAY0 + 930 * 60000)],
  ['日落前 2 分', () => setTime(sunset - 120e3)],
  ['夜 21:30', () => setTime(DAY0 + 1290 * 60000)],
  [ecl ? `食季 · 天顶站入影中（${new Date(ecl.mid + 8 * 3600e3).toISOString().slice(11, 16)}）` : '食季午夜', () => setTime(ecl ? ecl.mid : DAY0 + 24.9 * 3600e3)],
  ['满月夜 22:00', () => setTime(fmNight)],
  ['冬至正午', () => setTime(Date.UTC(2026, 11, 21, 4, 54))],
];
const pb = document.getElementById('presets')!;
for (const [label, fn] of presets) { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; pb.appendChild(b); }
const SEALS: [string, 'zhu' | 'bai'][] = [['瑞鹤', 'bai'], ['上元', 'zhu'], ['经时不散', 'bai'], ['端门', 'zhu']];
let sealI = 0;
document.getElementById('seal')!.onclick = () => { const [t, s] = SEALS[sealI++ % SEALS.length]; scene.stamp(t, s); };
if (shot.has('seal')) scene.stamp('瑞鹤', 'bai');
if (shot.has('click')) { const [cx, cy] = shot.get('click')!.split(',').map(Number); setTimeout(() => { scene.update(1); scene.input('click', cx * cv.width, cy * cv.height); }, 50); }
// Review-only capture: composite both canvases at device resolution and POST to the local review server.
async function capture(name: string) {
  const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height;
  const g = c.getContext('2d')!; g.drawImage(cv, 0, 0); g.drawImage(ov, 0, 0);
  const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
  await fetch(`/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  return `${c.width}x${c.height}`;
}
(window as unknown as { __capture: unknown }).__capture = capture;
(window as unknown as { __scene: unknown; __setTime: unknown }).__scene = scene;
(window as unknown as { __setTime: unknown }).__setTime = setTime;

const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2') as null | { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
let gpuMs = NaN; const queries: WebGLQuery[] = [];
let last = performance.now(), renders0 = 0;
function loop() {
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
  scene.update(dt);
  const before = scene.drumRenders, q = tq ? gl.createQuery() : null;
  if (q && tq) gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
  scene.render();
  if (q && tq) { gl.endQuery(tq.TIME_ELAPSED_EXT); if (scene.drumRenders > before) queries.push(q); else gl.deleteQuery(q); }
  while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) { const qq = queries.shift()!; if (!gl.getParameter(tq!.GPU_DISJOINT_EXT)) gpuMs = gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(qq); }
  const d = new Date(clock.now() + 8 * 3600e3), sky = scene.sky;
  document.getElementById('tl')!.textContent = `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 19)} CST`;
  if (document.activeElement !== slider) slider.value = String(d.getUTCHours() * 60 + d.getUTCMinutes());
  const lodge = lodgeOf(sky.lst, catalogAt(clock.now()).lodges).zh;
  document.getElementById('stat')!.textContent =
    `太阳高度 ${sky.sunAlt.toFixed(2)}° · 月高 ${sky.moonAlt.toFixed(1)}° · 月相 ${(sky.illum * 100).toFixed(0)}% · LST ${(sky.lst / 15).toFixed(3)}h · 中星 ${lodge}宿\n` +
    `鼓面重绘 ${scene.drumRenders - renders0} 次 · 上次 CPU ${scene.lastRenderMs.toFixed(2)} ms · GPU ${Number.isFinite(gpuMs) ? gpuMs.toFixed(2) + ' ms' : '（无计时扩展）'} · 目标帧率 ${scene.fps} · 画布 ${cv.width}×${cv.height}`;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
