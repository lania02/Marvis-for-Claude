// Entry: role detection → the window scene (内屏) or, until P5, a placeholder for the instrument (外屏).
import { installShim } from './we/shim';
import { installBridge, onWE } from './we/bridge';
import { WindowScene } from './window/scene';
import { skyAt } from './astro/ephemeris';

if (__DEV__) installShim();
installBridge();                                   // must run synchronously at load

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const overlay = document.createElement('canvas');
overlay.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
document.body.appendChild(overlay);
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: true });
if (!gl) { document.body.innerHTML = '<p style="color:#EEF1EC;font:16px serif;padding:2em">WebGL2 不可用：壁纸无法渲染。</p>'; throw new Error('WebGL2 unavailable'); }

const cfg = { role: 'auto', fpsCap: 30, paused: false };
const roleOf = () => (cfg.role !== 'auto' ? cfg.role : screen.width / screen.height < 1.7 ? 'window' : 'instrument');
let storage: Storage | null = null; try { storage = window.localStorage; } catch { storage = null; }
const scene = new WindowScene(gl, overlay.getContext('2d')!, undefined, storage);

onWE(e => {
  if (e.type === 'paused') { cfg.paused = e.paused; scene.paused = e.paused; }
  if (e.type === 'general' && e.fps) cfg.fpsCap = e.fps;
  if (e.type === 'props') { if (e.props.role) cfg.role = String(e.props.role); if ('focus' in e.props) scene.focus = Boolean(e.props.focus); }
});

function resize() {
  const dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  for (const c of [canvas, overlay]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  scene.resize(w, h);
}
addEventListener('resize', resize); resize();
const px = (e: MouseEvent) => [e.clientX * (canvas.width / innerWidth), e.clientY * (canvas.height / innerHeight)] as const;
let down: { x: number; y: number; t: number } | null = null;
addEventListener('mousedown', e => { const [x, y] = px(e); down = { x, y, t: performance.now() }; scene.input('down', x, y); });
addEventListener('mouseup', e => { const [x, y] = px(e); if (down && performance.now() - down.t < 300 && Math.hypot(x - down.x, y - down.y) < 8) scene.input('click', x, y); down = null; });
addEventListener('mousemove', e => { const [x, y] = px(e); scene.input('down', x, y); }, { passive: true });

// Frame scheduler: setTimeout at the state's target rate, then one rAF to draw (no 90 Hz rAF subscription).
let last = performance.now();
function tick() {
  const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now;
  if (roleOf() === 'window') { scene.update(dt); scene.render(); }
  else placeholderInstrument();
  const fps = cfg.paused ? 4 : Math.min(cfg.fpsCap, scene.state?.fps || 30);
  setTimeout(() => requestAnimationFrame(tick), 1000 / fps);
}
requestAnimationFrame(tick);

function placeholderInstrument() {
  const h = skyAt(Date.now()).sunAlt, v = h > 0 ? 0.8 : 0.1;
  gl!.bindFramebuffer(gl!.FRAMEBUFFER, null); gl!.viewport(0, 0, canvas.width, canvas.height);
  gl!.clearColor(0.79 * v + 0.06, 0.84 * v + 0.1, 0.81 * v + 0.13, 1); gl!.clear(gl!.COLOR_BUFFER_BIT);
}
