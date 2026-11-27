import { DEFAULT_SETTINGS, sanitizeSettings, createDynamics } from './dynamics.js';
import { UniverseRenderer, CanvasFallback } from './renderer.js';

const $ = id => document.getElementById(id);
const STORAGE_KEY = 'dark-tide.environment.v1';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const debug = new URLSearchParams(location.search).has('debug');
const forceCanvas = new URLSearchParams(location.search).get('renderer') === 'canvas';
let settings = { ...DEFAULT_SETTINGS };
try { settings = sanitizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch { /* Read-only hosts use session settings. */ }
// The normal UI deliberately caps influence below the dynamics module's limit.
settings.response = Math.min(settings.response, .45);
settings.motion = Math.min(settings.motion, .6);
let canvas = $('cosmos'), renderer, contextLost = false, hostPaused = false;
let frameHandle = 0, lastFrame = 0, nextDrawAt = 0, time = 12, frameCount = 0, fpsWindowFrames = 0, fpsAt = 0, measuredFPS = 0;
let state = { x: 0, y: 0, energy: 0, engagement: 0 }, toastTimer;
const dynamics = createDynamics({ response: settings.response });

function notify(message) {
  $('toast').textContent = message; $('toast').classList.add('shown');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('shown'), 2600);
}
function save() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* No network or storage workaround. */ } }
function createRenderer() {
  try { renderer = forceCanvas ? new CanvasFallback(canvas) : new UniverseRenderer(canvas, settings.quality); }
  catch (error) {
    console.warn('Dark Tide: using the low-complexity Canvas renderer.', error);
    // A canvas with a WebGL context cannot later return a 2D context.
    const replacement = canvas.cloneNode(false); canvas.replaceWith(replacement); canvas = replacement;
    renderer = new CanvasFallback(canvas);
  }
  contextLost = false;
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);
  $('renderer-note').textContent = renderer.backend === 'WebGL'
    ? '不可见时暂停绘制。设置仅保存在本机。'
    : '当前使用轻量画面。设置仅保存在本机。';
  document.body.dataset.renderer = renderer.backend;
  renderOnce();
}
function onContextLost(event) {
  event.preventDefault(); contextLost = true; renderer.lost = true; stop();
  notify('画面暂时休息，正在等待图形设备恢复');
}
function onContextRestored() {
  canvas.removeEventListener('webglcontextlost', onContextLost);
  canvas.removeEventListener('webglcontextrestored', onContextRestored);
  renderer.destroy(); createRenderer(); syncPlayback();
}
function diagnostics() {
  if (!debug) return;
  $('diagnostics').hidden = false;
  $('diagnostics').textContent = [
    `Renderer: ${renderer.backend}`,
    `Canvas: ${canvas.width} × ${canvas.height}`,
    `Particles: ${renderer.count.toLocaleString()}`,
    `Frames: ${frameCount} | ${measuredFPS.toFixed(1)} fps / ${renderer.config.fps} target`,
    `Pointer: ${state.x.toFixed(4)}, ${state.y.toFixed(4)} | energy ${state.energy.toFixed(4)}`,
    `State: ${running() ? 'running' : 'resting'} | reduced motion ${reducedMotion.matches}`,
  ].join('\n');
}
function renderOnce() {
  if (!renderer || contextLost) return;
  renderer.draw(time, state, settings.exposure); diagnostics();
}
function running() { return !settings.paused && !document.hidden && !hostPaused && !reducedMotion.matches && !contextLost; }
function stop() { if (frameHandle) cancelAnimationFrame(frameHandle); frameHandle = 0; lastFrame = 0; nextDrawAt = 0; }
function tick(now) {
  frameHandle = 0;
  if (!running()) return;
  const interval = 1000 / renderer.config.fps;
  if (!nextDrawAt || now + .5 >= nextDrawAt) {
    const dt = lastFrame ? Math.min(.1, (now-lastFrame)/1000) : 0;
    // Carry the frame deadline forward instead of discarding the rAF remainder.
    nextDrawAt = nextDrawAt ? nextDrawAt + interval : now + interval;
    if (nextDrawAt < now - interval) nextDrawAt = now + interval;
    lastFrame = now; state = dynamics.step(dt); time += dt * settings.motion;
    renderer.draw(time, state, settings.exposure); frameCount++; fpsWindowFrames++;
    if (!fpsAt) fpsAt = now;
    if (now-fpsAt > 1000) { measuredFPS = fpsWindowFrames / ((now-fpsAt)/1000); fpsWindowFrames = 0; fpsAt = now; diagnostics(); }
  }
  frameHandle = requestAnimationFrame(tick);
}
function syncPlayback() {
  stop();
  $('pause-button').setAttribute('aria-label', settings.paused ? '继续运动' : '暂停运动');
  $('pause-icon').setAttribute('d', settings.paused ? 'M9 5l10 7-10 7V5' : 'M9 6v12M15 6v12');
  if (running()) { fpsAt = 0; fpsWindowFrames = 0; frameHandle = requestAnimationFrame(tick); }
  else renderOnce();
}
function syncControls() {
  for (const key of ['response','motion','exposure']) { $(key).value = settings[key]; $(`${key}-value`).textContent = `${Math.round(settings[key]*100)}%`; }
  $('quality').value = settings.quality;
}
function applySettings(patch) {
  const before = settings;
  settings = sanitizeSettings({ ...settings, ...patch });
  settings.response = Math.min(settings.response,.45); settings.motion = Math.min(settings.motion,.6);
  dynamics.setResponse(settings.response); state = dynamics.step(0);
  if (before.quality !== settings.quality && !contextLost) renderer.setQuality(settings.quality);
  syncControls(); save(); syncPlayback(); renderOnce();
}
function setPanel(open, restoreFocus = true) {
  $('settings-panel').hidden = !open;
  $('settings-button').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('panel-open',open);
  if (open) { document.body.classList.remove('hide-interface'); dynamics.leave(); $('close-settings').focus(); }
  else if (restoreFocus) $('settings-button').focus();
}
async function fullscreen() {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
  catch { notify('当前窗口不支持全屏，可使用浏览器 F11'); }
}
function togglePause() { applySettings({paused:!settings.paused}); notify(settings.paused ? '时间暂时停下' : reducedMotion.matches ? '系统已启用减少动态效果' : '恢复缓慢流动'); }

$('settings-button').addEventListener('click',()=>setPanel($('settings-panel').hidden));
$('close-settings').addEventListener('click',()=>setPanel(false));
$('pause-button').addEventListener('click',togglePause);
$('fullscreen-button').addEventListener('click',fullscreen);
$('save-image-button').addEventListener('click',()=>{
  if(contextLost){notify('图形设备恢复后即可保存');return;}
  // Snapshot immediately after drawing; no persistent GPU readback buffer needed.
  renderOnce();
  canvas.toBlob(blob=>{
    if(!blob){notify('当前窗口无法导出图像');return;}
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download='dark-tide-wallpaper.png';document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);notify('静态画面已生成');
  },'image/png');
});
$('reset-button').addEventListener('click',()=>{dynamics.reset();applySettings({...DEFAULT_SETTINGS});notify('已恢复初始氛围');});
for (const key of ['response','motion','exposure']) $(key).addEventListener('input',event=>applySettings({[key]:Number(event.target.value)}));
$('quality').addEventListener('change',event=>applySettings({quality:event.target.value}));
document.addEventListener('fullscreenchange',()=>{$('fullscreen-button').setAttribute('aria-label',document.fullscreenElement?'退出全屏':'进入全屏');});
document.addEventListener('pointermove',event=>{
  if (event.pointerType==='touch' || !running()) return;
  if (event.target.closest('aside,button,select,input')) { dynamics.leave(); return; }
  dynamics.move(event.clientX/Math.max(1,innerWidth)*2-1,1-event.clientY/Math.max(1,innerHeight)*2,performance.now()/1000);
},{passive:true});
document.documentElement.addEventListener('pointerleave',()=>dynamics.leave());
window.addEventListener('blur',()=>dynamics.leave());
document.addEventListener('visibilitychange',()=>{dynamics.leave();syncPlayback();});
document.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||event.repeat)return;
  if(event.key==='Escape'){if(!$('settings-panel').hidden)setPanel(false);document.body.classList.remove('hide-interface');return;}
  if(event.target.matches('input,select,textarea,button') && event.key===' ')return;
  if(event.target.matches('input,select,textarea'))return;
  switch(event.key.toLowerCase()) {
    case 'g':event.preventDefault();setPanel($('settings-panel').hidden);break;
    case 'f':event.preventDefault();fullscreen();break;
    case ' ':event.preventDefault();togglePause();break;
    case 'h':event.preventDefault();setPanel(false,false);document.body.classList.toggle('hide-interface');break;
  }
});
reducedMotion.addEventListener('change',()=>{dynamics.reset();state=dynamics.step(0);syncPlayback();});
const resizeObserver = new ResizeObserver(()=>{if(renderer&&!contextLost){renderer.resize();renderOnce();}});
resizeObserver.observe($('universe'));

// Host adapters are optional; browser mode has no native/system permissions.
function hostPause(paused) {hostPaused=Boolean(paused);dynamics.leave();syncPlayback();}
window.wallpaperPropertyListener = {
  setPaused: hostPause,
  applyUserProperties(properties) {
    const patch={};
    for(const key of ['response','motion','exposure']){const value=properties?.[key]?.value;if(typeof value==='number'&&Number.isFinite(value))patch[key]=value;}
    if(Object.keys(patch).length)applySettings(patch);
  },
};
window.livelyPropertyListener = (name,value) => {
  if(['response','motion','exposure'].includes(name)){const n=Number(value);if(Number.isFinite(n))applySettings({[name]:n});}
};
window.livelyWallpaperPlaybackChanged = value => {
  try { const data=typeof value==='string'?JSON.parse(value):value; if(data&&typeof data.IsPaused==='boolean')hostPause(data.IsPaused); } catch { /* Ignore malformed host events. */ }
};

try { createRenderer();syncControls();syncPlayback();setTimeout(()=>document.body.classList.add('settled'),8000); }
catch(error){console.error('Dark Tide could not initialize.',error);$('welcome').textContent='当前浏览器无法绘制画面，请换用支持 Canvas 的浏览器。';}
