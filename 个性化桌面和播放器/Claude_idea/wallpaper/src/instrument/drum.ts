// WebGL2 renderer for the drum (浑象鼓面). Two passes, re-run only when something moved (≈ every 2–3 s):
//  1. mask pass (max-blended into an RGBA8 target): R = large crackle, G = crab-claw crackle, B = gold inlay
//     (stars, lodge lines, ecliptic, scales), A = the stars' own light at night. Instanced anti-aliased
//     capsules/discs projected onto the cylinder, so everything moves with sub-pixel smoothness as the globe turns.
//  2. body pass (full screen): celadon glaze lit by the real Sun (or the watch-room lamp at night), clear-coat
//     highlight, glaze thickness and bubbles, the crackle and gold from the mask, the fixed bronze meridian and
//     equator rings with engraved scales and patina, the GEO station nails, the zenith anchor boss, the Sun and
//     Moon inlays, and at night the GEO-distance Earth shadow drawn exactly as the stations see it.
import { program } from '../crane/renderer';
import { DrumGeom, INS } from './layout';

const QUAD_VS = `#version 300 es
layout(location=0) in vec2 q;
void main(){ gl_Position = vec4(q, 0.0, 1.0); }`;

const PROJ = `
uniform vec2 uRes; uniform vec4 uDrum; uniform float uLst;   // uDrum: xc, R, yEq, ky (px)
vec3 proj(float u, float v){ float ha = radians(mod(uLst - u + 540.0, 360.0) - 180.0); return vec3(uDrum.x + uDrum.y * sin(ha), uDrum.z - v * uDrum.w, cos(ha)); }
vec4 clip(vec2 p){ return vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0); }`;

const SEG_VS = `#version 300 es
layout(location=0) in vec2 q; layout(location=1) in vec4 a0; layout(location=2) in vec4 a1;
${PROJ}
uniform vec3 uW;                                      // line widths (px) for level 0 / 1 / 2
flat out vec2 vP0; flat out vec2 vP1; out float vW; flat out float vLevel;
void main(){
  vec3 p0 = proj(a0.x, a0.y), p1 = proj(a0.z, a0.w);
  if (min(p0.z, p1.z) < 0.03) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }
  vec2 d = p1.xy - p0.xy; float L = max(length(d), 1e-4); vec2 t = d / L, n = vec2(-t.y, t.x);
  float lv = a1.z, w = (lv < 0.5 ? uW.x : lv < 1.5 ? uW.y : uW.z) * mix(a1.x, a1.y, q.x);
  w *= mix(1.0, mix(p0.z, p1.z, q.x), abs(n.x));      // foreshortening across the cylinder
  float hw = max(w, 1.0) * 0.5 + 1.0;
  vec2 pos = mix(p0.xy, p1.xy, q.x) + t * (q.x * 2.0 - 1.0) * hw + n * q.y * hw;
  vP0 = p0.xy; vP1 = p1.xy; vW = w; vLevel = lv; gl_Position = clip(pos);
}`;
const SEG_FS = `#version 300 es
precision highp float;
uniform vec2 uRes; flat in vec2 vP0; flat in vec2 vP1; in float vW; flat in float vLevel; out vec4 o;
void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y), d = vP1 - vP0;
  float h = clamp(dot(p - vP0, d) / max(dot(d, d), 1e-6), 0.0, 1.0), dist = length(p - vP0 - d * h);
  float cov = clamp(max(vW, 1.0) * 0.5 + 0.5 - dist, 0.0, 1.0) * min(vW, 1.0);
  o = vLevel < 0.5 ? vec4(cov, 0.0, 0.0, 0.0) : vLevel < 1.5 ? vec4(0.0, cov, 0.0, 0.0) : vec4(0.0, 0.0, cov, 0.0);
}`;

const STAR_VS = `#version 300 es
layout(location=0) in vec2 q; layout(location=1) in vec4 s0; layout(location=2) in vec2 s1;   // s0: u v r glow; s1: ring r, halo
${PROJ}
out vec2 vD; flat out vec4 vS; flat out float vC; flat out vec2 vR;
void main(){
  vec3 p = proj(s0.x, s0.y);
  if (p.z < 0.02) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); return; }
  float R = max(max(s0.z * (1.0 + 4.0 * s1.y), s1.x + 1.5), 1.5) + 1.5;
  vD = q * R; vS = s0; vC = p.z; vR = s1; gl_Position = clip(p.xy + q * R);
}`;
const STAR_FS = `#version 300 es
precision highp float;
in vec2 vD; flat in vec4 vS; flat in float vC; flat in vec2 vR; out vec4 o;
void main(){
  float r = vS.z, dg = length(vec2(vD.x / max(vC, 0.2), vD.y)), d = length(vD);     // inlays foreshorten, light does not
  float gold = (1.0 - smoothstep(r - 0.5, r + 0.5, dg)) * min(1.0, r * 1.4);
  if (vR.x > 0.0) gold = max(gold, 0.85 * (1.0 - smoothstep(0.35, 0.95, abs(dg - vR.x))));   // 距星 ring
  float core = (1.0 - smoothstep(r * 0.6, r + 0.9, d)) * min(1.0, r * 1.2);
  float halo = vR.y * exp(-pow(d / (r * 2.6 + 1.0), 2.0)) * 0.45;
  float groove = r > 1.1 ? 0.55 * (1.0 - smoothstep(0.3, 0.8, abs(dg - r - 0.55))) : 0.0;   // the engraved seat around a larger inlay
  o = vec4(groove, 0.0, gold, vS.w * max(core, halo));
}`;

const BODY_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes; uniform vec4 uDrum; uniform float uLst; uniform sampler2D uMask;
uniform vec4 uRims;                 // yTopRim, yBotRim, rimHalf, bandTopY
uniform vec4 uRing;                 // meridian half-width, equator half-width, bandMidY, bandBotY
uniform vec3 uSunG; uniform float uSunI; uniform vec3 uSunCol; uniform vec3 uAmb; uniform float uNight; uniform float uLamp; uniform float uDim;
uniform vec3 uGlaze; uniform vec3 uCase; uniform vec3 uCrack; uniform vec3 uGold; uniform vec3 uBronze; uniform vec3 uPatina; uniform vec3 uMoonW; uniform vec3 uWarm;
uniform vec2 uGeo[56]; uniform int uGeoN; uniform float uZenLit; uniform float uUnit;
uniform vec4 uSunDisk; uniform vec4 uMoon; uniform vec3 uMoonPh; uniform vec3 uShadow;   // shadow: centre x, y, on
uniform float uLodge[28];

const float PI = 3.14159265;
float h2(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ return 0.55 * n3(p) + 0.3 * n3(p * 2.1 + 3.7) + 0.15 * n3(p * 4.3 + 7.1); }

// ground frame (x zenith, y east, z north) → screen frame (x right = west, y up = north, z toward the viewer)
vec3 toScreen(vec3 g){ return vec3(-g.y, g.z, g.x); }

float geoIllum(vec3 d, vec3 S){
  const float Req = 6378.137, Rg = 42164.0, Re = 6371.0, TU = 0.0046099, TP = 0.0046951;
  float b = Req * d.x, c = Req * Req - Rg * Rg, t = -b + sqrt(b * b - c);
  vec3 P = vec3(Req, 0.0, 0.0) + t * d; float s = dot(P, S);
  if (s >= 0.0) return 1.0;
  float dp = length(P - s * S), ru = Re + s * TU, rp = Re - s * TP;
  return clamp((dp - ru) / (rp - ru), 0.0, 1.0);
}

struct Lit { vec3 diff; float spec; float specSharp; };
Lit light(vec3 n, vec3 pos){
  vec3 L = toScreen(uSunG), V = vec3(0.0, 0.0, 1.0), H = normalize(L + V);
  float ndl = max(dot(n, L), 0.0);
  Lit l;
  l.diff = uAmb * (0.78 + 0.22 * n.z) + uSunCol * (uSunI * ndl);
  l.spec = uSunI * pow(max(dot(n, H), 0.0), 26.0);
  l.specSharp = uSunI * pow(max(dot(n, H), 0.0), 140.0);
  // watch-room lamp, upper left in front of the instrument
  vec3 lp = vec3(0.07 * uRes.x, -0.08 * uRes.y, 0.75 * uRes.x);
  vec3 ld = normalize(vec3(lp.x - pos.x, pos.y - lp.y, lp.z - pos.z));
  float fall = 1.0 / (1.0 + pow(length(pos.xy - lp.xy) / (0.34 * uRes.x), 2.0));
  l.diff += uWarm * (uLamp * max(dot(n, ld), 0.0) * fall);
  float ls = uLamp * pow(max(dot(n, normalize(ld + V)), 0.0), 30.0) * fall;
  l.spec += ls * 0.6; l.specSharp += ls;
  return l;
}

vec3 bronze(vec3 n, vec3 pos, float groove, float patinaMask){
  Lit l = light(n, pos);
  vec3 c = uBronze * (l.diff * 0.9) + uBronze * (l.spec * 0.7 + l.specSharp * 1.3);
  c = mix(c, uPatina * (l.diff * 0.95), clamp(patinaMask, 0.0, 1.0));
  return c * (1.0 - 0.55 * groove);
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  float xc = uDrum.x, R = uDrum.y, yEq = uDrum.z, ky = uDrum.w, s = (p.x - xc) / R;
  float onDrum = step(abs(s), 1.0) * step(uRims.x, p.y) * step(p.y, uRims.y);
  vec3 col;
  if (onDrum < 0.5) {
    // ---- the case: flat glaze, darkened where it meets the drum
    vec3 n = vec3(0.0, 0.0, 1.0); Lit l = light(n, vec3(p, 0.0));
    float t = fbm(vec3(p / (0.09 * uRes.x), 1.3));
    col = uCase * (1.0 - 0.05 * t) * l.diff + vec3(0.9, 0.95, 1.0) * l.spec * 0.05;
    float dx = max(abs(p.x - xc) - R, 0.0), dy = max(max(uRims.x - p.y, p.y - uRims.y), 0.0), dd = length(vec2(dx, dy));
    col *= 1.0 - 0.22 * exp(-dd / (7.0 * uUnit));
  } else {
    float ha = asin(clamp(s, -1.0, 1.0)), dec = (yEq - p.y) / ky, u = uLst - degrees(ha);
    vec3 n = vec3(sin(ha), 0.0, cos(ha)), pos = vec3(p, R * cos(ha));
    vec4 m = texelFetch(uMask, ivec2(gl_FragCoord.xy), 0);
    // ---- glaze: thickness (deeper colour where it pooled), bubbles, clear coat
    float ur = radians(u);
    vec3 cp = vec3(cos(ur) * 9.0, sin(ur) * 9.0, dec * 0.155);
    float thick = fbm(cp), fine = n3(cp * 7.0);
    vec3 alb = uGlaze * (1.0 - 0.07 * thick - 0.025 * fine);
    Lit l = light(n, pos);
    col = alb * l.diff;
    vec2 bc = vec2(u * 1.57, dec) / 1.5, bi = floor(bc), bf = fract(bc) - 0.5;
    float bh = h2(bi);
    if (bh < 0.025) { vec2 off = vec2(h2(bi + 3.1), h2(bi + 7.7)) - 0.5; float bd = length((bf - off * 0.6) * 1.5 * ky); float rb = 0.6 + 0.9 * h2(bi + 1.9);
      col += (vec3(0.05) * (1.0 - smoothstep(rb * 0.5, rb, bd)) - vec3(0.02) * smoothstep(rb * 0.6, rb, bd) * (1.0 - smoothstep(rb, rb + 0.7, bd))) * (1.0 - uNight * 0.7); }
    col += vec3(0.93, 0.96, 1.0) * (l.spec * 0.13);
    // ---- the band below the star field: alternate lodges faintly toned
    if (p.y > uRims.w && p.y < uRing.w) {
      int k = 0; for (int i = 0; i < 28; i++) { if (mod(u - uLodge[i] + 360.0, 360.0) < mod(u - uLodge[k] + 360.0, 360.0)) k = i; }
      if (k % 2 == 0 && p.y > uRing.z) col *= 0.955;
    }
    // ---- crackle: tea-brown lines; faint light catches the crack planes in the highlight
    col = mix(col, uCrack * l.diff, clamp(m.r * 0.3 + m.g * 0.17, 0.0, 1.0)) + vec3(1.0) * (l.spec * 0.08 * m.r);
    // ---- gold inlay (泥金): metallic
    vec3 gold = uGold * (l.diff * 0.6 + 0.08) + uGold * (l.spec * 0.35 + l.specSharp * 0.4);
    col = mix(col, gold, m.b);
    // ---- Earth's shadow at GEO distance (night only), exactly as seen from the station; dashed edge
    if (uShadow.z > 0.01) {
      vec3 dg = vec3(cos(radians(dec)) * cos(ha), -cos(radians(dec)) * sin(ha), sin(radians(dec)));
      float il = geoIllum(dg, uSunG);
      col *= 1.0 - 0.2 * uShadow.z * (1.0 - smoothstep(0.35, 0.65, il));
      float e = abs(il - 0.5), w = fwidth(il);
      float dash = step(0.45, fract(atan(p.y - uShadow.y, p.x - uShadow.x) * 18.0 / PI));
      col = mix(col, uMoonW * 0.55, uShadow.z * dash * (1.0 - smoothstep(0.0, 1.6 * w + 1e-4, e)) * step(il, 0.999) * step(0.001, il + w));
    }
    // ---- the stars' own light at night
    col += uMoonW * m.a * uNight;
    // ---- limb: the cylinder turns away
    col *= 0.7 + 0.3 * smoothstep(0.0, 0.4, cos(ha));
    // ---- Sun inlay: gold boss with twelve rays
    if (uSunDisk.w > 0.5) {
      vec2 d = p - uSunDisk.xy; float r = uSunDisk.z, dd = length(d);
      float ray = step(1.3 * r, dd) * step(dd, 1.85 * r) * step(abs(fract(atan(d.y, d.x) * 6.0 / PI + 0.5) - 0.5), 0.12);
      float disk = 1.0 - smoothstep(r - 0.7, r + 0.5, dd);
      vec3 bn = normalize(vec3(d.x / r * 0.7, -d.y / r * 0.7, 1.0) * disk + n * (1.0 - disk));
      Lit ls = light(bn, pos);
      vec3 g = uGold * (ls.diff * 0.75 + 0.18) + uGold * (ls.spec + ls.specSharp * 2.5) + uWarm * 0.25 * uSunI;
      col = mix(col, g * (1.0 + 0.25 * ray), max(disk, ray));
    }
    // ---- Moon: real phase (bright-limb angle χ), maria, earthshine
    if (uMoon.w > 0.5) {
      vec2 d = (p - uMoon.xy) / uMoon.z; float dd = length(d);
      if (dd < 1.25) {
        float a = 1.0 - smoothstep(0.93, 1.07, dd);
        vec3 N = vec3(d.x, -d.y, sqrt(max(0.0, 1.0 - dd * dd)));
        float ci = uMoonPh.x, si = sqrt(max(0.0, 1.0 - ci * ci)), chi = uMoonPh.y;
        vec3 Ls = vec3(-sin(chi) * si, cos(chi) * si, ci);                       // PA from north through east (east = left)
        float lit = smoothstep(-0.06, 0.08, dot(N, Ls));
        float lon = atan(N.x, N.z), lat = asin(clamp(N.y, -1.0, 1.0)), mare = 0.0;
        // principal maria (selenographic lon/lat, radius; degrees) — near side, north up, Mare Crisium on the west (right)
        vec4 M[11] = vec4[11](vec4(-16.,33.,15.,1.), vec4(18.,28.,9.,1.), vec4(31.,8.,11.,1.), vec4(59.,17.,7.,1.), vec4(51.,-8.,9.,1.), vec4(35.,-15.,5.,1.),
                               vec4(-57.,18.,22.,1.), vec4(-17.,-21.,9.,1.), vec4(-39.,-24.,5.,1.), vec4(0.,56.,6.,1.), vec4(4.,13.,4.,1.));
        for (int i = 0; i < 11; i++) { vec2 c = radians(M[i].xy); float g = acos(clamp(sin(lat) * sin(c.y) + cos(lat) * cos(c.y) * cos(lon - c.x), -1.0, 1.0));
          mare = max(mare, 1.0 - smoothstep(radians(M[i].z) * 0.7, radians(M[i].z) * 1.15, g)); }
        vec2 ty = radians(vec2(-11., -43.)); float gt = acos(clamp(sin(lat) * sin(ty.y) + cos(lat) * cos(ty.y) * cos(lon - ty.x), -1.0, 1.0));
        float albedo = (1.0 - 0.3 * mare) + 0.12 * (1.0 - smoothstep(0.02, 0.07, gt));
        vec3 day = mix(uMoonW, uGold, 0.22) * (l.diff * 0.8 + 0.2), dark = uGlaze * l.diff * 0.72;
        vec3 night = uMoonW * 1.05, nightDark = vec3(0.16, 0.2, 0.25) * (0.5 + uMoonPh.z);
        vec3 litC = mix(day, night, uNight) * albedo, darkC = mix(dark, nightDark, uNight) * (0.9 + 0.1 * albedo);
        vec3 mc = mix(darkC, litC, lit);
        if (uNight > 0.3) col += uMoonW * 0.1 * uNight * (1.0 - smoothstep(1.0, 1.25, dd)) * step(1.0, dd);   // glow just off the limb
        col = mix(col, mc, a);
      }
    }
  }
  // ---- fixed bronze: rims (hoops at the drum ends), equator ring with the GEO nails, meridian ring with scales
  float rh = uRims.z;
  for (int k = 0; k < 2; k++) {
    float yr = k == 0 ? uRims.x : uRims.y, t = (p.y - yr) / rh;
    if (abs(t) < 1.0 && abs(s) < 1.0) {
      float ha = asin(clamp(s, -1.0, 1.0));
      vec3 n = normalize(vec3(sin(ha), -t * 0.9, cos(ha) * sqrt(max(0.05, 1.0 - t * t))));
      float pat = smoothstep(0.55, 0.8, n3(vec3(p.x * 0.05, p.y * 0.4, float(k)))) * smoothstep(0.5, 0.95, abs(t));
      vec3 b = bronze(n, vec3(p, R * cos(ha)), smoothstep(0.82, 1.0, abs(t)) * 0.5, pat * 0.7);
      col = mix(col, b * (0.55 + 0.45 * smoothstep(0.0, 0.3, cos(ha))), 1.0 - smoothstep(0.85, 1.0, abs(t)));
    }
  }
  float eh = uRing.y, te = (p.y - yEq) / eh;
  if (abs(te) < 1.0 && abs(s) < 1.0) {
    float ha = asin(clamp(s, -1.0, 1.0));
    vec3 n = normalize(vec3(sin(ha), -te * 0.9, cos(ha) * sqrt(max(0.05, 1.0 - te * te))));
    vec3 b = bronze(n, vec3(p, R * cos(ha)), 0.0, 0.25 * smoothstep(0.6, 0.85, n3(vec3(p.x * 0.08, 2.0, 5.0))));
    col = mix(col, b * (0.55 + 0.45 * smoothstep(0.0, 0.3, cos(ha))), 1.0 - smoothstep(0.8, 1.0, abs(te)));
  }
  // GEO station nails (fixed hour angles): bronze by day, station lights by night, dark in Earth's shadow
  float rn = 2.7 * uUnit;
  if (abs(p.y - yEq) < rn + 2.0) {
    for (int i = 0; i < 56; i++) {
      if (i >= uGeoN) break;
      float ha = radians(uGeo[i].x), x = xc + R * sin(ha);
      vec2 d = vec2((p.x - x) / max(cos(ha), 0.25), p.y - yEq); float dd = length(d);
      if (dd < rn + 1.5) {
        float a = 1.0 - smoothstep(rn - 0.6, rn + 0.6, dd), lit = uGeo[i].y;
        vec3 n = normalize(vec3(sin(ha) + d.x / rn * 0.8, -d.y / rn * 0.8, cos(ha) + 0.6));
        vec3 b = bronze(n, vec3(p, R * cos(ha)), 0.0, 0.0);
        vec3 lamp = uMoonW * (0.78 + 0.25 * (1.0 - dd / rn));
        vec3 c = mix(b, mix(b * 0.8, lamp, lit), uNight);
        c = mix(c, vec3(0.05, 0.07, 0.09), (1.0 - lit) * uNight * (1.0 - smoothstep(rn * 0.35, rn * 0.75, dd)));   // eclipsed: hollow
        col = mix(col, c * (0.6 + 0.4 * smoothstep(0.0, 0.3, cos(ha))), a);
        if (uNight > 0.3) col += uMoonW * 0.14 * lit * uNight * exp(-pow(dd / (rn * 2.0), 2.0)) * (1.0 - a);
      }
    }
  }
  // meridian ring (中星线 / 子午环): graduated in declination (left, 360°) and in 去极度 (right, 365¼ 古度)
  float mw = uRing.x, tm = (p.x - xc) / mw;
  if (abs(tm) < 1.0 && p.y > uRims.x - rh && p.y < uRims.y + rh) {
    vec3 n = normalize(vec3(tm * 0.85, 0.0, sqrt(max(0.05, 1.0 - tm * tm))));
    float dec = (yEq - p.y) / ky, groove = 0.0;
    if (dec > -45.5 && dec < 45.5) {
      if (tm < -0.05) { float f = abs(fract(dec + 0.5) - 0.5) * ky, L = mod(floor(dec + 0.5), 10.0) == 0.0 ? 0.95 : mod(floor(dec + 0.5), 5.0) == 0.0 ? 0.62 : 0.34;
        groove = (1.0 - smoothstep(0.35, 0.9, f)) * step(-1.0 + (1.0 - L), tm) * step(tm, -0.12); }
      else if (tm > 0.05) { float g = (90.0 - dec) * 365.25 / 360.0, f = abs(fract(g + 0.5) - 0.5) * ky * 360.0 / 365.25, L = mod(floor(g + 0.5), 10.0) == 0.0 ? 0.95 : mod(floor(g + 0.5), 5.0) == 0.0 ? 0.62 : 0.34;
        groove = (1.0 - smoothstep(0.35, 0.9, f)) * step(tm, 1.0 - (1.0 - L)) * step(0.12, tm); }
    }
    float pat = smoothstep(0.6, 0.85, n3(vec3(p.x * 0.3, p.y * 0.035, 9.0))) * (0.35 + 0.65 * smoothstep(0.55, 0.95, abs(tm)));
    vec3 b = bronze(n, vec3(p, R), groove, max(pat, groove * 0.6));
    b *= 1.0 + 0.06 * (n3(vec3(p.x * 2.0, p.y * 0.02, 3.0)) - 0.5);                 // brushed along the ring
    col = mix(col, b, 1.0 - smoothstep(0.85, 1.0, abs(tm)));
  }
  // zenith anchor station: a boss where the rings cross; its gem is the tether's top — dark when eclipsed
  { vec2 d = p - vec2(xc, yEq); float dd = length(d), rz = 8.5 * uUnit;
    if (dd < rz + 1.5) {
      float a = 1.0 - smoothstep(rz - 0.7, rz + 0.6, dd);
      vec3 n = normalize(vec3(d.x / rz, -d.y / rz, 1.2));
      vec3 b = bronze(n, vec3(p, R), smoothstep(rz * 0.55, rz * 0.62, dd) * (1.0 - smoothstep(rz * 0.62, rz * 0.7, dd)), 0.0);
      float gem = 1.0 - smoothstep(rz * 0.3, rz * 0.42, dd);
      vec3 on = mix(uGold * 1.15, uMoonW * 1.1, uNight), off = vec3(0.05, 0.07, 0.09);
      b = mix(b, mix(off, on, uZenLit), gem);
      col = mix(col, b, a);
    }
    if (uNight > 0.3 && uZenLit > 0.5) col += uMoonW * 0.22 * uNight * uZenLit * exp(-pow(dd / (rz * 2.4), 2.0)) * step(rz, dd);
  }
  col *= 1.0 - 0.4 * uDim;
  // ordered dither against banding in the dark glaze
  col += (h2(p) - 0.5) / 255.0;
  o = vec4(col, 1.0);
}`;

export interface DrumUniforms {
  lst: number; sunG: number[]; sunI: number; sunCol: number[]; amb: number[]; night: number; lamp: number; dim: number;
  glaze: number[]; case: number[]; crack: number[]; gold: number[]; bronze: number[]; patina: number[]; moonW: number[]; warm: number[];
  geo: Array<{ ha: number; lit: number }>; zenLit: number;
  sun: { x: number; y: number; r: number; vis: boolean }; moon: { x: number; y: number; r: number; vis: boolean; cosi: number; chi: number; earthshine: number };
  shadow: { x: number; y: number; on: number }; lodges: number[];
}

export class DrumRenderer {
  private seg: WebGLProgram; private star: WebGLProgram; private body: WebGLProgram;
  private quad: WebGLVertexArrayObject; private full: WebGLVertexArrayObject;
  private segVao: WebGLVertexArrayObject | null = null; private segN = 0; private segBuf: WebGLBuffer | null = null;
  private goldVao: WebGLVertexArrayObject | null = null; private goldN = 0; private goldBuf: WebGLBuffer | null = null;
  private starVao: WebGLVertexArrayObject | null = null; private starN = 0; private starBuf: WebGLBuffer | null = null;
  private fbo: WebGLFramebuffer | null = null; private mask: WebGLTexture | null = null; private size = { w: 0, h: 0 };
  private loc = new Map<WebGLProgram, Record<string, WebGLUniformLocation | null>>();

  constructor(private gl: WebGL2RenderingContext) {
    this.seg = program(gl, SEG_VS, SEG_FS); this.star = program(gl, STAR_VS, STAR_FS); this.body = program(gl, QUAD_VS, BODY_FS);
    const quadBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.quad = gl.createVertexArray()!;          // template only; instanced VAOs rebind it
    const fb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, fb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.full = gl.createVertexArray()!; gl.bindVertexArray(this.full); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.quadBuf = quadBuf!;
  }
  private quadBuf: WebGLBuffer;

  private u(p: WebGLProgram, name: string) {
    let m = this.loc.get(p); if (!m) { m = {}; this.loc.set(p, m); }
    if (!(name in m)) m[name] = this.gl.getUniformLocation(p, name);
    return m[name];
  }

  /** Instanced VAO: `stride` floats per instance split into vec4 (+ vec4 / vec2) attributes at locations 1, 2. */
  private instanced(data: Float32Array, sizes: number[], starQuad: boolean): [WebGLVertexArrayObject, WebGLBuffer] {
    const gl = this.gl, vao = gl.createVertexArray()!; gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    if (starQuad) {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    }
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const buf = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = sizes.reduce((a, b) => a + b, 0) * 4; let off = 0;
    sizes.forEach((n, i) => { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, n, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(i + 1, 1); off += n * 4; });
    gl.bindVertexArray(null);
    return [vao, buf];
  }

  /** Crackle segments (8 floats each, from crackle.ts). Static. */
  setCrackle(seg: Float32Array) { [this.segVao, this.segBuf] = this.instanced(seg, [4, 4], false); this.segN = seg.length / 8; }
  /** Gold line work (same 8-float layout, level 2). Rebuilt daily (ecliptic and lodges precess). */
  setGold(seg: Float32Array) {
    if (this.goldBuf) this.gl.deleteBuffer(this.goldBuf);
    [this.goldVao, this.goldBuf] = this.instanced(seg, [4, 4], false); this.goldN = seg.length / 8;
  }
  /** Stars: u, v, r, glow, ringR, halo (6 floats each). Rebuilt daily. */
  setStars(data: Float32Array) {
    if (this.starBuf) this.gl.deleteBuffer(this.starBuf);
    [this.starVao, this.starBuf] = this.instanced(data, [4, 2], true); this.starN = data.length / 6;
  }

  private ensure(w: number, h: number) {
    if (this.size.w === w && this.size.h === h && this.fbo) return;
    const gl = this.gl;
    if (this.mask) gl.deleteTexture(this.mask); if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.mask = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.mask);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.mask, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('drum mask framebuffer incomplete');
    this.size = { w, h };
  }

  draw(g: DrumGeom, f: DrumUniforms) {
    const gl = this.gl, W = g.W, H = g.H, unit = H / 1080;
    this.ensure(W, H);
    // ---- 1. mask
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    const common = (p: WebGLProgram) => {
      gl.useProgram(p);
      gl.uniform2f(this.u(p, 'uRes'), W, H); gl.uniform4f(this.u(p, 'uDrum'), g.xc, g.R, g.yEq, g.ky); gl.uniform1f(this.u(p, 'uLst'), f.lst);
    };
    common(this.seg);
    gl.uniform3f(this.u(this.seg, 'uW'), 1.25 * unit, 0.8 * unit, 0.95 * unit);
    if (this.segVao) { gl.bindVertexArray(this.segVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.segN); }
    if (this.goldVao) { gl.bindVertexArray(this.goldVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.goldN); }
    common(this.star);
    if (this.starVao) { gl.bindVertexArray(this.starVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.starN); }
    gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND);
    // ---- 2. body
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    const p = this.body; common(p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.mask); gl.uniform1i(this.u(p, 'uMask'), 0);
    const bandY = (v: number) => g.yEq - v * g.ky;
    gl.uniform4f(this.u(p, 'uRims'), bandY(INS.vRimTop), bandY(INS.vRimBot), INS.rimHalf * H, bandY(INS.band.top));
    gl.uniform4f(this.u(p, 'uRing'), INS.meridianHalf * W, INS.equatorHalf * H, bandY(INS.band.mid), bandY(INS.band.bot));
    const v3 = (n: string, c: number[]) => gl.uniform3f(this.u(p, n), c[0], c[1], c[2]);
    v3('uSunG', f.sunG); gl.uniform1f(this.u(p, 'uSunI'), f.sunI); v3('uSunCol', f.sunCol); v3('uAmb', f.amb);
    gl.uniform1f(this.u(p, 'uNight'), f.night); gl.uniform1f(this.u(p, 'uLamp'), f.lamp); gl.uniform1f(this.u(p, 'uDim'), f.dim);
    v3('uGlaze', f.glaze); v3('uCase', f.case); v3('uCrack', f.crack); v3('uGold', f.gold); v3('uBronze', f.bronze); v3('uPatina', f.patina); v3('uMoonW', f.moonW); v3('uWarm', f.warm);
    const geo = new Float32Array(112); f.geo.slice(0, 56).forEach((s, i) => { geo[i * 2] = s.ha; geo[i * 2 + 1] = s.lit; });
    gl.uniform2fv(this.u(p, 'uGeo'), geo); gl.uniform1i(this.u(p, 'uGeoN'), Math.min(56, f.geo.length));
    gl.uniform1f(this.u(p, 'uZenLit'), f.zenLit); gl.uniform1f(this.u(p, 'uUnit'), unit);
    gl.uniform4f(this.u(p, 'uSunDisk'), f.sun.x, f.sun.y, f.sun.r, f.sun.vis ? 1 : 0);
    gl.uniform4f(this.u(p, 'uMoon'), f.moon.x, f.moon.y, f.moon.r, f.moon.vis ? 1 : 0);
    gl.uniform3f(this.u(p, 'uMoonPh'), f.moon.cosi, f.moon.chi, f.moon.earthshine);
    gl.uniform3f(this.u(p, 'uShadow'), f.shadow.x, f.shadow.y, f.shadow.on);
    gl.uniform1fv(this.u(p, 'uLodge'), new Float32Array(f.lodges.slice(0, 28)));
    gl.bindVertexArray(this.full); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
  }
}
