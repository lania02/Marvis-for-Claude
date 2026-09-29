// P0 skeleton: proves the pipeline end to end (bridge → clock → ephemeris → WebGL2 → frame scheduler).
// Rendering is a placeholder sky driven by the real sun altitude; P2 replaces it with the window scene.
import { installShim } from './we/shim';
import { installBridge, onWE } from './we/bridge';
import { skyAt } from './astro/ephemeris';

if (__DEV__) installShim();
const { hasWE } = installBridge();          // must run synchronously at load

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false });
if (!gl) {
  document.body.innerHTML = '<p style="color:#EEF1EC;font:16px serif;padding:2em">WebGL2 不可用：壁纸无法渲染。</p>';
  throw new Error('WebGL2 unavailable');   // fail loud
}

const state = { paused: false, fpsCap: 30, role: 'auto' as string, debug: false };
onWE(e => {
  if (e.type === 'paused') state.paused = e.paused;
  if (e.type === 'general' && e.fps) state.fpsCap = e.fps;
  if (e.type === 'props') { state.role = String(e.props.role ?? state.role); state.debug = Boolean(e.props.debug ?? state.debug); }
});

const resolveRole = () => state.role !== 'auto' ? state.role : (screen.width / screen.height < 1.7 ? 'window' : 'instrument');

const vs = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
const fs = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform vec3 zen, hor;
void main(){ o = vec4(mix(hor, zen, pow(uv.y, .8)), 1.); }`;
function compile(type: number, src: string) {
  const s = gl!.createShader(type)!; gl!.shaderSource(s, src); gl!.compileShader(s);
  if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? 'shader');
  return s;
}
const prog = gl.createProgram()!;
gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
gl.bindAttribLocation(prog, 0, 'p'); gl.linkProgram(prog);
const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const DAY = { zen: hex('#2F6682'), hor: hex('#7FA6A8') }, DUSK = { zen: hex('#3A4E6A'), hor: hex('#C79A6B') }, NIGHT = { zen: hex('#0E1824'), hor: hex('#1C2E44') };
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mixv = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

function resize() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
}

function render() {
  resize();
  const h = skyAt(Date.now()).sunAlt;
  const [a, b, t] = h >= -1 ? [DUSK, DAY, sstep(-1, 9, h)] : [NIGHT, DUSK, sstep(-9, -1, h)];
  gl!.viewport(0, 0, canvas.width, canvas.height);
  gl!.useProgram(prog);
  gl!.uniform3fv(gl!.getUniformLocation(prog, 'zen'), mixv(a.zen, b.zen, t));
  gl!.uniform3fv(gl!.getUniformLocation(prog, 'hor'), mixv(a.hor, b.hor, t));
  gl!.drawArrays(gl!.TRIANGLES, 0, 3);
}

// Frame scheduler: setTimeout at the target interval, then one rAF to draw. Avoids a 90 Hz rAF subscription;
// callbacks queued while WE is paused are dropped by the timestamp guard.
let last = 0;
function tick() {
  const now = performance.now();
  if (!state.paused && now - last >= 1000 / state.fpsCap - 2) { last = now; render(); }
  setTimeout(() => requestAnimationFrame(tick), state.paused ? 250 : 1000 / state.fpsCap);
}
requestAnimationFrame(tick);

if (__DEV__) console.info('[metastable] dev build', { hasWE, role: resolveRole() });
