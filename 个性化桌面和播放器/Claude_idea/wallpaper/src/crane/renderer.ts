// 工笔 crane renderer. Pass 1 draws skinned cranes into a 2× supersampled G-buffer (lit fill + part/instance
// ids). Pass 2 resolves to the canvas: box-downsamples the fill and draws ink lines wherever the id changes,
// so every form (body, neck, each wing panel, each primary) gets its own outline — the 白描 line.
import { BONES, Mesh } from './rig';

export interface Light {
  keyDir: [number, number, number]; keyCol: [number, number, number];
  ambTop: [number, number, number]; ambBottom: [number, number, number];
  flood: [number, number, number];
}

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
uniform vec3 uKeyDir, uKeyCol, uAmbTop, uAmbBottom, uFlood, uCam; uniform float uInst;
layout(location=0) out vec4 oCol; layout(location=1) out vec4 oId;
vec3 base(uint c){
  if (c == 0u) return vec3(0.933, 0.945, 0.925);   // 月白 plumage
  if (c == 1u) return vec3(0.105, 0.125, 0.14);    // 墨 secondaries, neck
  if (c == 2u) return vec3(0.71, 0.21, 0.17);      // 丹顶 bare crown
  if (c == 3u) return vec3(0.56, 0.55, 0.42);      // olive bill
  return vec3(0.23, 0.25, 0.26);                   // legs
}
void main(){
  vec3 n = normalize(vN);
  vec3 v = normalize(uCam - vW);
  if (dot(n, v) < 0.0) n = -n;                      // thin panels are double-sided: light the face we see
  float hemi = n.y * 0.5 + 0.5;
  vec3 amb = mix(uAmbBottom, uAmbTop, hemi);
  float key = clamp((dot(n, uKeyDir) + 0.5) / 1.5, 0.0, 1.0);   // wrap: a low sun still gilds the belly
  float flood = clamp(-n.y * 0.75 + 0.25, 0.0, 1.0);
  vec3 lit = amb + uKeyCol * key + uFlood * flood;
  vec3 c = base(vCol);
  // 工笔 fills stay flat: lighting only modulates, it never models strongly.
  float model = vPart >= 4u && vPart != 6u && vPart != 7u ? 0.3 : 0.42;   // wings stay nearly flat like 平涂
  vec3 col = c * mix(vec3(1.0), lit, model) + (vCol == 1u ? 0.04 * lit : vec3(0.0));
  oCol = vec4(col, 1.0);
  oId = vec4(float(vPart) / 255.0, uInst / 255.0, 0.0, 1.0);
}`;

const QUAD_VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

const RESOLVE_FS = `#version 300 es
precision highp float;
uniform sampler2D uCol; uniform sampler2D uId; uniform vec4 uInk; uniform vec2 uOrigin;
out vec4 o;
vec2 idAt(ivec2 q){ return texelFetch(uId, q, 0).rg; }
void main(){
  ivec2 b = ivec2(gl_FragCoord.xy - uOrigin) * 2;
  vec4 c = vec4(0.0); float e = 0.0;
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) {
    ivec2 q = b + ivec2(i, j);
    c += texelFetch(uCol, q, 0);
    vec2 s = idAt(q);
    float diff = 0.0;
    diff += float(any(greaterThan(abs(idAt(q + ivec2(1, 0)) - s), vec2(0.001))));
    diff += float(any(greaterThan(abs(idAt(q + ivec2(0, 1)) - s), vec2(0.001))));
    diff += float(any(greaterThan(abs(idAt(q + ivec2(-1, 0)) - s), vec2(0.001))));
    diff += float(any(greaterThan(abs(idAt(q + ivec2(0, -1)) - s), vec2(0.001))));
    e += min(1.0, diff);
  }
  c *= 0.25; e *= 0.25;
  float a = e * uInk.a;
  vec3 pm = c.rgb * (1.0 - a) + uInk.rgb * a;
  o = vec4(pm, c.a * (1.0 - a) + a);
}`;

function shader(gl: WebGL2RenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader compile failed');
  return s;
}
function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link failed');
  return p;
}

export class CraneRenderer {
  private prog: WebGLProgram; private resolve: WebGLProgram;
  private vao: WebGLVertexArrayObject; private quad: WebGLVertexArrayObject; private count: number;
  private fbo: WebGLFramebuffer | null = null; private col: WebGLTexture | null = null; private id: WebGLTexture | null = null; private depth: WebGLRenderbuffer | null = null;
  private w = 0; private h = 0;
  private u: Record<string, WebGLUniformLocation | null> = {};

  constructor(private gl: WebGL2RenderingContext, mesh: Mesh) {
    this.prog = program(gl, VS, FS); this.resolve = program(gl, QUAD_VS, RESOLVE_FS);
    for (const n of ['uBones', 'uModel', 'uVP', 'uKeyDir', 'uKeyCol', 'uAmbTop', 'uAmbBottom', 'uFlood', 'uCam', 'uInst']) this.u[n] = gl.getUniformLocation(this.prog, n);
    this.vao = gl.createVertexArray()!; gl.bindVertexArray(this.vao);
    const buf = (data: ArrayBufferView, loc: number, size: number, int: boolean) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      if (int) gl.vertexAttribIPointer(loc, size, gl.UNSIGNED_BYTE, 0, 0); else gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    buf(mesh.pos, 0, 3, false); buf(mesh.nrm, 1, 3, false); buf(mesh.attr, 2, 4, true);
    this.count = mesh.count;
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, qb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** Allocate the 2× supersampled G-buffer for a canvas of w×h device pixels. */
  resize(w: number, h: number) {
    if (w === this.w && h === this.h) return;
    const gl = this.gl; this.w = w; this.h = h;
    const W = w * 2, H = h * 2;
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Start a frame: clear the whole G-buffer (ids 0 = background). */
  begin() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.w * 2, this.h * 2); gl.disable(gl.SCISSOR_TEST);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.prog); gl.bindVertexArray(this.vao);
  }

  /** Viewport in canvas device pixels (origin bottom-left). */
  viewport(x: number, y: number, w: number, h: number) {
    const gl = this.gl; gl.enable(gl.SCISSOR_TEST);
    gl.viewport(x * 2, y * 2, w * 2, h * 2); gl.scissor(x * 2, y * 2, w * 2, h * 2);
  }

  draw(vp: Float32Array, model: Float32Array, bones: Float32Array, cam: number[], light: Light, inst: number) {
    const gl = this.gl, u = this.u;
    gl.uniformMatrix4fv(u.uBones, false, bones); gl.uniformMatrix4fv(u.uModel, false, model); gl.uniformMatrix4fv(u.uVP, false, vp);
    gl.uniform3fv(u.uKeyDir, light.keyDir); gl.uniform3fv(u.uKeyCol, light.keyCol); gl.uniform3fv(u.uAmbTop, light.ambTop);
    gl.uniform3fv(u.uAmbBottom, light.ambBottom); gl.uniform3fv(u.uFlood, light.flood); gl.uniform3fv(u.uCam, cam);
    gl.uniform1f(u.uInst, inst);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }

  /** Resolve to the default framebuffer (premultiplied alpha) with ink lines. */
  finish(ink: [number, number, number, number]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST);
    gl.viewport(0, 0, this.w, this.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.resolve); gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.col);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.id);
    gl.uniform1i(gl.getUniformLocation(this.resolve, 'uCol'), 0); gl.uniform1i(gl.getUniformLocation(this.resolve, 'uId'), 1);
    gl.uniform4fv(gl.getUniformLocation(this.resolve, 'uInk'), ink); gl.uniform2f(gl.getUniformLocation(this.resolve, 'uOrigin'), 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
