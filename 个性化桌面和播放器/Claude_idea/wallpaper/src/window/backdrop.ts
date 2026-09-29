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
// --- single-scattering atmosphere (km); ground at sea level on the equator
const float RE = 6360.0, RA = 6460.0, HR = 8.0, HM = 1.2;
const vec3 BR = vec3(5.8e-3, 13.5e-3, 33.1e-3); const float BM = 21e-3;
vec2 raySphere(vec3 o, vec3 d, float r){ float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c; if (h < 0.0) return vec2(-1.0); h = sqrt(h); return vec2(-b - h, -b + h); }
vec3 scatter(vec3 d, vec3 s){
  vec3 o = vec3(0.0, RE + 0.05, 0.0);
  float tMax = raySphere(o, d, RA).y; float g = raySphere(o, d, RE).x; if (g > 0.0) tMax = min(tMax, g);
  float dt = tMax / 12.0, odR = 0.0, odM = 0.0; vec3 sumR = vec3(0.0), sumM = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    vec3 p = o + d * (float(i) + 0.5) * dt; float h = length(p) - RE;
    float hr = exp(-h / HR) * dt, hm = exp(-h / HM) * dt; odR += hr; odM += hm;
    vec2 ls = raySphere(p, s, RA); if (raySphere(p, s, RE).x > 0.0) continue;       // sample in Earth's shadow
    float ldt = ls.y / 6.0, lR = 0.0, lM = 0.0;
    for (int j = 0; j < 6; j++) { vec3 q = p + s * (float(j) + 0.5) * ldt; float hh = length(q) - RE; lR += exp(-hh / HR) * ldt; lM += exp(-hh / HM) * ldt; }
    vec3 att = exp(-(BR * (odR + lR) + BM * 1.1 * (odM + lM)));
    sumR += att * hr; sumM += att * hm;
  }
  float mu = dot(d, s), pR = 3.0 / (16.0 * 3.14159) * (1.0 + mu * mu);
  float gg = 0.76, pM = 3.0 / (8.0 * 3.14159) * ((1.0 - gg * gg) * (1.0 + mu * mu)) / ((2.0 + gg * gg) * pow(1.0 + gg * gg - 2.0 * gg * mu, 1.5));
  return 20.0 * (sumR * BR * pR + sumM * BM * pM);
}
vec3 toSrgb(vec3 c){ return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
void main(){
  vec2 ndc = uv * 2.0 - 1.0;
  float xe = (ndc.x - uShift) * uAspect / uF, ye = ndc.y / uF;
  vec3 d = normalize(vec3(xe, ye * cos(uPitch) + sin(uPitch), ye * sin(uPitch) - cos(uPitch)));
  float el = asin(clamp(d.y, -1.0, 1.0));
  float g = acos(clamp(dot(d, uSun), -1.0, 1.0));
  vec3 col = mix(uHor, uZen, pow(clamp(el / 1.2, 0.0, 1.0), 0.55));
  // Physical single scattering (Rayleigh + Mie) along the view ray, sun transmittance per sample.
  vec3 phys = scatter(d, uSun);
  float physL = dot(phys, vec3(0.2126, 0.7152, 0.0722));
  vec3 physHue = phys / max(physL, 1e-4);
  float low = 1.0 - smoothstep(4.0, 22.0, uSunAlt);
  float up = smoothstep(-8.0, -1.0, uSunAlt);
  // Grade into the palette: the palette sets value and family; physics lends the warm/cool drift near the
  // sun and the brightness structure (strongest at low sun, where the real sky is most colourful).
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 graded = lum * physHue * mix(0.9, 1.25, clamp(physL * 4.0, 0.0, 1.0));
  col = mix(col, graded, (0.1 + 0.18 * low) * up * (1.0 - smoothstep(0.3, 0.9, d.y)));   // physics tints the lower sky; the zenith stays 石青
  col += uDusk * exp(-g * g / 0.45) * low * up * 0.35;              // sun-side glow
  col += vec3(1.0, 0.93, 0.8) * exp(-g * g / 0.012) * up * 0.16;    // tight aureole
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
  // icon zone: the same sky, only quieter — no grain, a gentle darkening toward the left edge, and a luminance
  // cap (Y <= 0.18) so white labels keep 4.5:1. No separate colour, so there is no seam where it meets the sky.
  float x = uv.x, zone = 1.0 - smoothstep(uZone, uZone + 0.06, x);
  col += grain * (1.0 - zone);
  col *= 1.0 - 0.05 * zone * (1.0 - x / max(uZone + 0.06, 1e-3));
  vec3 lin = toLin(col); float Y = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  if (Y > 0.175) lin *= mix(1.0, 0.175 / Y, zone);          // 0.175 leaves room for the dither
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
  /** Rebuild the cached sky if needed. Returns true when it was rebuilt. */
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
    return rebuilt;
  }
  get texture() { return this.tex!; }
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
  get texture() { return this.tex; }
  draw(w: number, h: number) {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog); gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(gl.getUniformLocation(this.prog, 'uTex'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
  }
}

const COMPOSE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D uSky, uCel, uHigh, uRoof, uLow; uniform float uCelOn;
vec4 over(vec4 dst, vec4 src){ return vec4(src.rgb + dst.rgb * (1.0 - src.a), 1.0); }   // premultiplied "over"
// Each layer is only fetched in the band where it can be non-zero (uv.y from the bottom):
// high clouds above 0.33, the roof and low clouds below 0.34, stars and Moon above the ridge line.
void main(){
  vec4 c = texture(uSky, uv);
  if (uCelOn > 0.5 && uv.y > 0.19) c = over(c, texture(uCel, uv));
  if (uv.y > 0.33) c = over(c, texture(uHigh, uv));
  else { c = over(c, texture(uRoof, uv)); if (uv.y > 0.1) c = over(c, texture(uLow, uv)); }
  o = c;
}`;

/** One full-screen pass: sky → celestial → high clouds → roof → low clouds (instead of five blended blits). */
export class Compositor {
  private prog: WebGLProgram; private quad: WebGLVertexArrayObject; private loc: Record<string, WebGLUniformLocation | null> = {};
  constructor(private gl: WebGL2RenderingContext) {
    this.prog = program(gl, VS, COMPOSE_FS);
    for (const n of ['uSky', 'uCel', 'uHigh', 'uRoof', 'uLow', 'uCelOn']) this.loc[n] = gl.getUniformLocation(this.prog, n);
    this.quad = gl.createVertexArray()!; gl.bindVertexArray(this.quad);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  }
  draw(w: number, h: number, t: { sky: WebGLTexture; cel: WebGLTexture; high: WebGLTexture; roof: WebGLTexture; low: WebGLTexture }, celOn: boolean) {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
    gl.useProgram(this.prog); gl.bindVertexArray(this.quad);
    const texs = [t.sky, t.cel, t.high, t.roof, t.low], names = ['uSky', 'uCel', 'uHigh', 'uRoof', 'uLow'];
    texs.forEach((tx, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tx); gl.uniform1i(this.loc[names[i]], i); });
    gl.uniform1f(this.loc.uCelOn, celOn ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
