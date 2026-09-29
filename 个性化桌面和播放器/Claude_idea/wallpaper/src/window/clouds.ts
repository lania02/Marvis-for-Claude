// 祥云: two screen-space cloud layers rendered at half resolution ~10×/s and composited every frame.
// High layer: long thin wisps (drawn before the roof). Low layer: "低映端门" billows around the roof ends
// (drawn after the roof) with 工笔 treatment — wash (晕染), an outline on the upward cloud heads (勾勒),
// and uneven interiors (留白). Low sun adds a silver-gold rim on the sun side; at night the floodlights
// light the undersides of the low clouds.
import { program } from '../crane/renderer';

const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform float uT, uLayer, uAspect, uNight, uLow, uFlood, uZone, uLower;
uniform vec3 uCloud, uShade, uRim; uniform vec2 uSunScr;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float density(vec2 q){
  if (uLayer < 0.5) {                                  // high wisps: stretched, sparse
    vec2 p = vec2(q.x * uAspect * 1.2 + uT * 0.004, q.y * 7.0);
    p += 0.35 * vec2(fbm(p * 0.6 + uT * 0.002), fbm(p * 0.6 - 3.0));
    float band = smoothstep(0.35, 0.55, q.y) * (1.0 - smoothstep(0.92, 1.0, q.y));
    return smoothstep(0.52, 0.78, fbm(p)) * band;
  }
  vec2 p = vec2(q.x * uAspect * 2.2 + uT * 0.0025, q.y * 9.0);  // low billows around the roof line
  p += 0.55 * vec2(fbm(p * 0.5 + uT * 0.0015), fbm(p * 0.5 + 5.0));
  float y = q.y + uLower;                               // before sunset the clouds sink toward the gate
  float band = smoothstep(0.12, 0.17, y) * (1.0 - smoothstep(0.24, 0.33, y));   // wreathe the ridge, keep off the windows
  float ends = 0.35 + 0.65 * max(1.0 - smoothstep(0.34, 0.46, q.x), smoothstep(0.86, 0.97, q.x));   // gathered at the gate's ends
  return smoothstep(0.42, 0.72, fbm(p)) * band * ends;
}
void main(){
  vec2 q = uv;
  float d = density(q);
  float e = 1.5 / 400.0;
  vec2 grad = vec2(0.0);
  if (uLayer > 0.5 || uLow > 0.01) grad = vec2(density(q + vec2(e, 0.0)) - d, density(q + vec2(0.0, e)) - d);
  float a = uLayer < 0.5 ? d * 0.16 : d * 0.5;
  vec3 col = mix(uShade, uCloud, 0.55 + 0.45 * fbm(q * 40.0));                 // 留白: uneven interior
  // 勾勒: an ink-light outline where density crosses the edge, on cloud heads that face up
  float edge = (1.0 - smoothstep(0.0, 0.09, abs(d - 0.32))) * step(0.0, -grad.y) * step(0.5, uLayer);
  col = mix(col, uShade * 0.82, edge * 0.55 * (1.0 - uNight * 0.7)); a = max(a, edge * 0.3);
  // silver-gold rim on the sun side at low sun
  float rim = clamp(dot(normalize(grad + 1e-6), -uSunScr), 0.0, 1.0) * smoothstep(0.02, 0.2, d) * (1.0 - smoothstep(0.35, 0.7, d));
  col += uRim * rim * uLow * 0.9;
  // night: floodlit undersides of the low clouds near the anchor
  col += vec3(0.9, 0.62, 0.36) * uFlood * uLayer * smoothstep(0.3, 0.0, abs(q.x - 0.66)) * 0.35 * d;
  float zone = 1.0 - smoothstep(uZone, uZone + 0.06, q.x);
  a *= 1.0 - zone;
  o = vec4(col * a, a);
}`;

const BLIT_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uTex;
void main(){ o = texture(uTex, uv); }`;

export interface CloudParams { t: number; night: number; low: number; flood: number; zone: number; lower: number; cloud: number[]; shade: number[]; rim: number[]; sunScr: [number, number] }

export class Clouds {
  private prog: WebGLProgram; private blit: WebGLProgram; private quad: WebGLVertexArrayObject;
  private layers: { tex: WebGLTexture; fbo: WebGLFramebuffer }[] = [];
  private w = 0; private h = 0; private lastT = -1;
  constructor(private gl: WebGL2RenderingContext) {
    this.prog = program(gl, VS, FS); this.blit = program(gl, VS, BLIT_FS);
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  }
  private alloc(w: number, h: number) {
    const gl = this.gl; this.layers.forEach(l => { gl.deleteTexture(l.tex); gl.deleteFramebuffer(l.fbo); }); this.layers = [];
    for (let k = 0; k < 2; k++) {
      const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.layers.push({ tex, fbo });
    }
    this.w = w; this.h = h; this.lastT = -1;
  }
  /** Re-render both layers if ≥0.1 s has passed (clouds change slowly). */
  update(W: number, H: number, p: CloudParams) {
    const k = Math.min(0.5, 960 / W), w = Math.max(2, Math.round(W * k)), h = Math.max(2, Math.round(H * k));   // soft clouds: ≤960 px wide
    if (w !== this.w || h !== this.h) this.alloc(w, h);
    if (this.lastT >= 0 && p.t - this.lastT < 0.1) return;
    this.lastT = p.t;
    const gl = this.gl; gl.useProgram(this.prog); gl.bindVertexArray(this.quad); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST);
    const U = (n: string) => gl.getUniformLocation(this.prog, n);
    gl.uniform1f(U('uT'), p.t); gl.uniform1f(U('uAspect'), W / H); gl.uniform1f(U('uNight'), p.night); gl.uniform1f(U('uLow'), p.low);
    gl.uniform1f(U('uFlood'), p.flood); gl.uniform1f(U('uZone'), p.zone); gl.uniform1f(U('uLower'), p.lower);
    gl.uniform3fv(U('uCloud'), p.cloud); gl.uniform3fv(U('uShade'), p.shade); gl.uniform3fv(U('uRim'), p.rim); gl.uniform2fv(U('uSunScr'), p.sunScr);
    this.layers.forEach((l, k) => { gl.bindFramebuffer(gl.FRAMEBUFFER, l.fbo); gl.viewport(0, 0, w, h); gl.uniform1f(U('uLayer'), k); gl.drawArrays(gl.TRIANGLES, 0, 3); });
  }
  texture(layer: 0 | 1) { return this.layers[layer].tex; }
  draw(layer: 0 | 1, W: number, H: number, alpha = 1) {
    const gl = this.gl; if (!this.layers.length) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, alpha); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.blit); gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.layers[layer].tex); gl.uniform1i(gl.getUniformLocation(this.blit, 'uTex'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
  }
}
