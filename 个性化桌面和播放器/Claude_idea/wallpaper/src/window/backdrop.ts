// Window backdrop: sky + silk + mineral grain + icon-zone clamp + dither, rendered into a cached texture
// only when the sun moves (>0.05°) or the size changes, then blitted every frame.
// P2 sky: analytic gradient anchored to the real sun direction (glow, horizon brightening); P4 swaps in the
// Hillaire LUT, keeping this pass's interface.
import { program } from '../crane/renderer';
import { CAM } from './camera';

const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const SKY_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes; uniform vec3 uSun; uniform float uSunAlt, uNight, uZone, uPitch, uF, uAspect, uShift;
uniform vec3 uZen, uHor, uIcon, uDusk;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 toLin(vec3 c){ return pow(c, vec3(2.2)); }
vec3 toSrgb(vec3 c){ return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
void main(){
  vec2 ndc = uv * 2.0 - 1.0;
  float xe = (ndc.x - uShift) * uAspect / uF, ye = ndc.y / uF;
  vec3 d = normalize(vec3(xe, ye * cos(uPitch) + sin(uPitch), ye * sin(uPitch) - cos(uPitch)));
  float el = asin(clamp(d.y, -1.0, 1.0));
  float g = acos(clamp(dot(d, uSun), -1.0, 1.0));
  vec3 col = mix(uHor, uZen, pow(clamp(el / 1.2, 0.0, 1.0), 0.55));
  float low = 1.0 - smoothstep(4.0, 22.0, uSunAlt);                  // warm glow only when the sun is low
  float up = smoothstep(-8.0, -1.0, uSunAlt);
  col += uDusk * exp(-g * g / 0.45) * low * up * 0.55;              // wide sun-side glow
  col += vec3(1.0, 0.93, 0.8) * exp(-g * g / 0.012) * up * 0.18;    // tight aureole
  col += uHor * pow(1.0 - clamp(el / 0.6, 0.0, 1.0), 6.0) * 0.08;   // horizon brightening
  // silk: warp and weft threads with irregular thickness, plus fibre noise
  vec2 px = gl_FragCoord.xy;
  float warp = 0.5 + 0.5 * sin(px.x * 1.9 + hash(vec2(floor(px.x / 2.0), 0.0)) * 6.28);
  float weft = 0.5 + 0.5 * sin(px.y * 2.1 + hash(vec2(0.0, floor(px.y / 2.0))) * 6.28);
  float fibre = hash(floor(px / 1.0));
  float silk = (warp * 0.5 + weft * 0.5 - 0.5) * 0.04 + (fibre - 0.5) * 0.012;
  col *= 1.0 + silk * mix(1.0, 0.5, uNight);
  // mineral grain (石青 pigment): rare bright specks, sky only
  float grain = step(0.9965, hash(floor(px / 2.0) + 7.0)) * 0.05 * (1.0 - uNight);
  // icon zone: quiet flat 石青 with a soft feather; luminance clamp Y <= 0.18 (white labels keep 4.5:1)
  float x = uv.x, zone = 1.0 - smoothstep(uZone, uZone + 0.06, x);
  col = mix(col + grain * (1.0 - zone), uIcon * (0.96 + 0.04 * uv.y), zone);
  col *= 1.0 - 0.06 * zone * (1.0 - x / max(uZone, 1e-3));
  vec3 lin = toLin(col); float Y = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  if (zone > 0.01 && Y > 0.18) lin *= mix(1.0, 0.18 / Y, zone);
  col = toSrgb(lin);
  col += (hash(px + 13.0) - 0.5) / 255.0;                           // dither: kills banding in night gradients
  o = vec4(col, 1.0);
}`;

const BLIT_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D uTex;
void main(){ o = texture(uTex, uv); }`;

export interface SkyPalette { zen: number[]; hor: number[]; icon: number[]; dusk: number[] }

export class Backdrop {
  private sky: WebGLProgram; private blit: WebGLProgram; private quad: WebGLVertexArrayObject;
  private tex: WebGLTexture | null = null; private fbo: WebGLFramebuffer | null = null;
  private key = ''; private w = 0; private h = 0;
  constructor(private gl: WebGL2RenderingContext) {
    this.sky = program(gl, VS, SKY_FS); this.blit = program(gl, VS, BLIT_FS);
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  }
  private alloc(w: number, h: number) {
    const gl = this.gl; if (this.tex) gl.deleteTexture(this.tex); if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    this.w = w; this.h = h; this.key = '';
  }
  /** Rebuild if needed, then draw. Returns true when the cache was rebuilt. */
  draw(w: number, h: number, sun: number[], sunAlt: number, night: number, pal: SkyPalette, zone: number): boolean {
    const gl = this.gl; if (w !== this.w || h !== this.h) this.alloc(w, h);
    const key = `${Math.round(sunAlt * 20)}|${Math.round(night * 40)}|${zone}`;
    let rebuilt = false;
    if (key !== this.key) {
      rebuilt = true; this.key = key;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST);
      gl.useProgram(this.sky); gl.bindVertexArray(this.quad);
      const U = (n: string) => gl.getUniformLocation(this.sky, n);
      gl.uniform2f(U('uRes'), w, h); gl.uniform3fv(U('uSun'), sun); gl.uniform1f(U('uSunAlt'), sunAlt); gl.uniform1f(U('uNight'), night);
      gl.uniform1f(U('uZone'), zone); gl.uniform1f(U('uPitch'), (CAM.pitchDeg * Math.PI) / 180);
      gl.uniform1f(U('uF'), 1 / Math.tan((CAM.fovDeg * Math.PI) / 360)); gl.uniform1f(U('uAspect'), w / h); gl.uniform1f(U('uShift'), 2 * CAM.tetherX - 1);
      gl.uniform3fv(U('uZen'), pal.zen); gl.uniform3fv(U('uHor'), pal.hor); gl.uniform3fv(U('uIcon'), pal.icon); gl.uniform3fv(U('uDusk'), pal.dusk);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND);
    gl.useProgram(this.blit); gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(gl.getUniformLocation(this.blit, 'uTex'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return rebuilt;
  }
}

/** Blit an arbitrary RGBA canvas (premultiplied) over the framebuffer — used for the roof layer. */
export class LayerBlit {
  private prog: WebGLProgram; private quad: WebGLVertexArrayObject; private tex: WebGLTexture;
  constructor(private gl: WebGL2RenderingContext) {
    this.prog = program(gl, VS, BLIT_FS);
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  upload(src: HTMLCanvasElement | OffscreenCanvas) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }
  draw(w: number, h: number) {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog); gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(gl.getUniformLocation(this.prog, 'uTex'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
  }
}
