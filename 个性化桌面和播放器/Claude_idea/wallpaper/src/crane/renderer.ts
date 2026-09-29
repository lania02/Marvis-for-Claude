// 工笔 renderer for cranes and the tether hardware. Pass 1 draws meshes into a 2× supersampled G-buffer
// covering only a screen region (the flock's bounding box), so the cost scales with what is on screen.
// Pass 2 composites that region over the scene: box-downsampled fill plus ink lines wherever the part/
// instance id changes — every form (body, neck, each wing panel, each primary) gets its own 白描 outline.
import { BONES, Mesh } from './rig';
import { ident, Mat4 } from '../gl/mat4';

export interface Light {
  keyDir: [number, number, number]; keyCol: [number, number, number];
  ambTop: [number, number, number]; ambBottom: [number, number, number];
  flood: [number, number, number];
}
export interface Region { x: number; y: number; w: number; h: number }   // canvas device px, origin bottom-left

const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in uvec4 aAttr;
uniform mat4 uBones[${BONES}]; uniform mat4 uModel; uniform mat4 uVP;
out vec3 vN; out vec3 vW; flat out uint vCol; flat out uint vPart;
void main(){
  mat4 M = uModel * uBones[aAttr.y];
  vec4 w = M * vec4(aPos, 1.0);
  vW = w.xyz; vN = mat3(M) * aNrm; vCol = aAttr.x; vPart = aAttr.z;
  gl_Position = uVP * w;
}`;

const FS = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vW; flat in uint vCol; flat in uint vPart;
uniform vec3 uKeyDir, uKeyCol, uAmbTop, uAmbBottom, uFlood, uCam; uniform float uInst, uTermH, uFloodBase, uInkW;
layout(location=0) out vec4 oCol; layout(location=1) out vec4 oId;
vec3 base(uint c){
  if (c == 0u) return vec3(0.933, 0.945, 0.925);   // 月白 plumage
  if (c == 1u) return vec3(0.105, 0.125, 0.14);    // 墨 secondaries, neck
  if (c == 2u) return vec3(0.71, 0.21, 0.17);      // 丹顶 bare crown
  if (c == 3u) return vec3(0.56, 0.55, 0.42);      // olive bill
  if (c == 5u) return vec3(0.165, 0.196, 0.22);    // tether ribbon
  if (c == 6u) return vec3(0.42, 0.36, 0.25);      // bronze collar (patinated)
  return vec3(0.23, 0.25, 0.26);                   // legs
}
void main(){
  vec3 n = normalize(vN);
  vec3 v = normalize(uCam - vW);
  if (dot(n, v) < 0.0) n = -n;                      // thin panels are double-sided: light the face we see
  float hemi = n.y * 0.5 + 0.5;
  vec3 amb = mix(uAmbBottom, uAmbTop, hemi);
  float sunlit = smoothstep(-6.0, 6.0, vW.y - uTermH);             // above the terminator the sun still shines
  float key = clamp((dot(n, uKeyDir) + 0.5) / 1.5, 0.0, 1.0) * sunlit;
  float floodK = clamp(-n.y * 0.75 + 0.25, 0.0, 1.0) * exp(-max(0.0, vW.y - uFloodBase) / 80.0);
  vec3 lit = amb + uKeyCol * key + uFlood * floodK;
  vec3 c = base(vCol);
  float model = vCol >= 5u ? 0.9 : (vPart >= 4u && vPart != 6u && vPart != 7u ? 0.3 : 0.42);
  vec3 col = c * mix(vec3(1.0), lit, model) + (vCol == 1u ? 0.04 * lit : vec3(0.0));
  if (vCol == 5u) col += uKeyCol * sunlit * 0.45;          // the tether above the terminator catches the last sun
  oCol = vec4(col, 1.0);
  oId = vec4(float(vPart) / 255.0, uInst / 255.0, uInkW, 1.0);
}`;

const QUAD_VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const RESOLVE_FS = `#version 300 es
precision highp float;
uniform sampler2D uCol; uniform sampler2D uId; uniform vec4 uInk; uniform vec2 uOrigin;
out vec4 o;
// One output pixel = a 2×2 block of the supersampled G-buffer. Fetch the surrounding 4×4 id texels once,
// then test each of the four subsamples against its four neighbours from registers.
void main(){
  ivec2 b = ivec2(gl_FragCoord.xy - uOrigin) * 2 - 1;
  vec3 n[16];
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) n[j * 4 + i] = texelFetch(uId, b + ivec2(i, j), 0).rgb;
  float e = 0.0; vec4 c = vec4(0.0);
  for (int j = 1; j < 3; j++) for (int i = 1; i < 3; i++) {
    c += texelFetch(uCol, b + ivec2(i, j), 0);
    vec3 s = n[j * 4 + i], l = n[j * 4 + i - 1], r = n[j * 4 + i + 1], d = n[(j - 1) * 4 + i], u = n[(j + 1) * 4 + i];
    float diff = float(any(greaterThan(abs(l.rg - s.rg), vec2(0.001))) || any(greaterThan(abs(r.rg - s.rg), vec2(0.001)))
                    || any(greaterThan(abs(d.rg - s.rg), vec2(0.001))) || any(greaterThan(abs(u.rg - s.rg), vec2(0.001))));
    e += diff * max(max(s.b, l.b), max(max(r.b, d.b), u.b));
  }
  c *= 0.25; e *= 0.25;
  float a = e * uInk.a;
  o = vec4(c.rgb * (1.0 - a) + uInk.rgb * a, c.a * (1.0 - a) + a);   // premultiplied
}`;

function shader(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader compile failed');
  return s;
}
export function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link failed');
  return p;
}

/** Clip-space crop so that `r` (device px, bottom-left origin) of a W×H canvas fills the viewport. */
export function cropTo(vp: Mat4, r: Region, W: number, H: number): Mat4 {
  const x0 = (r.x / W) * 2 - 1, x1 = ((r.x + r.w) / W) * 2 - 1, y0 = (r.y / H) * 2 - 1, y1 = ((r.y + r.h) / H) * 2 - 1;
  const C = ident(); C[0] = 2 / (x1 - x0); C[5] = 2 / (y1 - y0); C[12] = -(x1 + x0) / (x1 - x0); C[13] = -(y1 + y0) / (y1 - y0);
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) { let s = 0; for (let k = 0; k < 4; k++) s += C[k * 4 + rr] * vp[c * 4 + k]; out[c * 4 + rr] = s; }
  return out;
}

interface GpuMesh { vao: WebGLVertexArrayObject; count: number }

export class CraneRenderer {
  private prog: WebGLProgram; private resolve: WebGLProgram; private quad: WebGLVertexArrayObject;
  private meshes: GpuMesh[] = [];
  private fbo: WebGLFramebuffer | null = null; private col: WebGLTexture | null = null; private id: WebGLTexture | null = null; private depth: WebGLRenderbuffer | null = null;
  private cap = { w: 0, h: 0 }; private region: Region = { x: 0, y: 0, w: 1, h: 1 };
  private u: Record<string, WebGLUniformLocation | null> = {}; private ru: Record<string, WebGLUniformLocation | null> = {};

  constructor(private gl: WebGL2RenderingContext, mesh?: Mesh) {
    this.prog = program(gl, VS, FS); this.resolve = program(gl, QUAD_VS, RESOLVE_FS);
    for (const n of ['uBones', 'uModel', 'uVP', 'uKeyDir', 'uKeyCol', 'uAmbTop', 'uAmbBottom', 'uFlood', 'uCam', 'uInst', 'uTermH', 'uFloodBase', 'uInkW']) this.u[n] = gl.getUniformLocation(this.prog, n);
    for (const n of ['uCol', 'uId', 'uInk', 'uOrigin']) this.ru[n] = gl.getUniformLocation(this.resolve, n);
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    if (mesh) this.addMesh(mesh);
  }

  addMesh(mesh: Mesh): number {
    const gl = this.gl, vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
    const buf = (data: ArrayBufferView, loc: number, size: number, int: boolean) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      if (int) gl.vertexAttribIPointer(loc, size, gl.UNSIGNED_BYTE, 0, 0); else gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    buf(mesh.pos, 0, 3, false); buf(mesh.nrm, 1, 3, false); buf(mesh.attr, 2, 4, true);
    gl.bindVertexArray(null);
    this.meshes.push({ vao, count: mesh.count });
    return this.meshes.length - 1;
  }

  private ensure(w: number, h: number) {
    if (w <= this.cap.w && h <= this.cap.h) return;
    const gl = this.gl; this.cap = { w: Math.max(w, this.cap.w), h: Math.max(h, this.cap.h) };
    for (const t of [this.col, this.id]) if (t) gl.deleteTexture(t);
    if (this.depth) gl.deleteRenderbuffer(this.depth); if (this.fbo) gl.deleteFramebuffer(this.fbo);
    const W = this.cap.w * 2, H = this.cap.h * 2;
    const tex = (fmt: number) => { const t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, W, H);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); return t; };
    this.col = tex(gl.RGBA8); this.id = tex(gl.RGBA8);
    this.depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H);
    this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.col, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.id, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('crane G-buffer incomplete');
  }

  /** Start a batch covering `region` of the canvas. */
  begin(region: Region) {
    const gl = this.gl; this.region = region; this.ensure(region.w, region.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, region.w * 2, region.h * 2);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, region.w * 2, region.h * 2);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.prog);
  }

  /** Optional sub-viewport inside the region (review grid). Device px relative to the region, bottom-left. */
  subViewport(x: number, y: number, w: number, h: number) { const gl = this.gl; gl.viewport(x * 2, y * 2, w * 2, h * 2); gl.scissor(x * 2, y * 2, w * 2, h * 2); }

  draw(meshIdx: number, vp: Float32Array, model: Float32Array, bones: Float32Array, cam: number[], light: Light, inst: number, termH = -1e9, floodBase = 58, inkW = 1) {
    const gl = this.gl, u = this.u, m = this.meshes[meshIdx];
    gl.uniformMatrix4fv(u.uBones, false, bones); gl.uniformMatrix4fv(u.uModel, false, model); gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform3fv(u.uKeyDir, light.keyDir); gl.uniform3fv(u.uKeyCol, light.keyCol); gl.uniform3fv(u.uAmbTop, light.ambTop);
    gl.uniform3fv(u.uAmbBottom, light.ambBottom); gl.uniform3fv(u.uFlood, light.flood); gl.uniform3fv(u.uCam, cam);
    gl.uniform1f(u.uInst, inst); gl.uniform1f(u.uTermH, termH); gl.uniform1f(u.uFloodBase, floodBase); gl.uniform1f(u.uInkW, inkW);
    gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.count);
  }

  /** Composite the batch over the default framebuffer (premultiplied, blended) inside its region. */
  finish(ink: [number, number, number, number], clear = false) {
    const gl = this.gl, r = this.region;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST);
    if (clear) { gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.viewport(r.x, r.y, r.w, r.h);                        // rasterise only the region (not a scissored full-screen triangle)
    gl.enable(gl.SCISSOR_TEST); gl.scissor(r.x, r.y, r.w, r.h);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.resolve); gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.col);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.id);
    gl.uniform1i(this.ru.uCol, 0); gl.uniform1i(this.ru.uId, 1);
    gl.uniform4fv(this.ru.uInk, ink); gl.uniform2f(this.ru.uOrigin, r.x, r.y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND);
  }
}
