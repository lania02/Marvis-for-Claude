// Entry: role detection → the window scene (内屏「窗」) or the instrument scene (外屏「仪」).
import { installShim } from './we/shim';
import { installBridge, onWE } from './we/bridge';
import { WindowScene, wallClock } from './window/scene';
import { InstrumentScene } from './instrument/scene';

if (__DEV__) installShim();
installBridge();                                   // must run synchronously at load

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const overlay = document.createElement('canvas');
overlay.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none';
document.body.appendChild(overlay);
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: true });
if (!gl) { document.body.innerHTML = '<p style="color:#EEF1EC;font:16px serif;padding:2em">WebGL2 不可用：壁纸无法渲染。</p>'; throw new Error('WebGL2 unavailable'); }
const octx = overlay.getContext('2d')!;

const cfg = { role: 'auto', fpsCap: 30, paused: false, focus: false, propsSeen: false };
const roleOf = () => (cfg.role !== 'auto' ? cfg.role : screen.width / screen.height < 1.7 ? 'window' : 'instrument');
let storage: Storage | null = null; try { storage = window.localStorage; } catch { storage = null; }

// The scene is created on the first frame after WE has delivered the properties (or 400 ms), so an explicit
// role never flashes the other scene; a later role change swaps scenes in place.
let scene: WindowScene | InstrumentScene | null = null, sceneRole = '';
const bootAt = performance.now();
function current(): WindowScene | InstrumentScene | null {
  const r = roleOf();
  if (scene && sceneRole === r) return scene;
  if (!scene && !cfg.propsSeen && performance.now() - bootAt < 400) return null;
  octx.clearRect(0, 0, overlay.width, overlay.height);
  scene = r === 'window' ? new WindowScene(gl!, octx, wallClock, storage) : new InstrumentScene(gl!, octx, wallClock);
  sceneRole = r; scene.paused = cfg.paused; if (scene instanceof WindowScene) scene.focus = cfg.focus;
  scene.resize(canvas.width, canvas.height);
  return scene;
}

onWE(e => {
  if (e.type === 'paused') { cfg.paused = e.paused; if (scene) scene.paused = e.paused; }
  if (e.type === 'general' && e.fps) cfg.fpsCap = e.fps;
  if (e.type === 'props') {
    cfg.propsSeen = true;
    if (e.props.role) cfg.role = String(e.props.role);
    if ('focus' in e.props) { cfg.focus = Boolean(e.props.focus); if (scene instanceof WindowScene) scene.focus = cfg.focus; }
  }
});
// Latin star names use the embedded Crimson Pro italic; redraw the overlay once it is ready.
document.fonts?.load('italic 16px "Crimson Pro"').catch(() => undefined);

function resize() {
  const dpr = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
  for (const c of [canvas, overlay]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  scene?.resize(w, h);
}
addEventListener('resize', resize); resize();
const px = (e: MouseEvent) => [e.clientX * (canvas.width / innerWidth), e.clientY * (canvas.height / innerHeight)] as const;
let down: { x: number; y: number; t: number } | null = null;
addEventListener('mousedown', e => { const [x, y] = px(e); down = { x, y, t: performance.now() }; scene?.input('down', x, y); });
addEventListener('mouseup', e => { const [x, y] = px(e); if (down && performance.now() - down.t < 300 && Math.hypot(x - down.x, y - down.y) < 8) scene?.input('click', x, y); down = null; });
addEventListener('mousemove', e => { const [x, y] = px(e); scene?.input('down', x, y); }, { passive: true });

// Frame scheduler: setTimeout at the state's target rate, then one rAF to draw (no 90 Hz rAF subscription).
let last = performance.now();
function tick() {
  const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000); last = now;
  const s = current();
  if (s) { s.update(dt); s.render(); }
  const want = s instanceof InstrumentScene ? s.fps : s?.state?.fps || 30;
  const fps = cfg.paused ? 4 : Math.min(cfg.fpsCap, want);
  setTimeout(() => requestAnimationFrame(tick), 1000 / fps);
}
requestAnimationFrame(tick);
