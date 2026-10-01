// The mounted paper strip (题跋条) on the left of the instrument: a small hanging scroll — rods, silk mounting
// (绫, pale azurite) with the two 惊燕 ribbons, Xuan paper with fibres — carrying vertical text and a seal stack.
// Seals are procedural: 朱文 or 白文, seal-paste grain, uneven pressure, chipped edges, fibre bleed.
import { mulberry32 } from '../core/rng';
import { INS } from './layout';

export const F_ZH = '"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif';
export const F_SEAL = '"LiSu","隶书","STLiti","Noto Serif SC",serif';
const PAPER = '#ECE8DC', SILK = '#A9BCC0', SILK_D = '#8FA6AC', ROD = '#3A2F28', INK = '#1D2327', SEAL = [158, 59, 48];

export interface Seal { text: string; style: 'zhu' | 'bai'; t0: number; note: string }
export interface ScrollContent { columns: string[]; seals: Seal[] }

/** Strip rectangle and its parts in px. */
export function stripGeom(W: number, H: number) {
  const x0 = INS.strip.x0 * W, x1 = INS.strip.x1 * W, y0 = INS.strip.y0 * H, y1 = INS.strip.y1 * H;
  const side = 0.0062 * W, rod = 0.0052 * H;
  const paper = { x0: x0 + side, x1: x1 - side, y0: y0 + rod + 0.066 * H, y1: y1 - rod - 0.04 * H };
  return { x0, x1, y0, y1, side, rod, paper };
}

function paperTexture(w: number, h: number, seed: number) {
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const g = c.getContext('2d')!, r = mulberry32(seed);
  g.fillStyle = PAPER; g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 26; i++) {                                         // cloudy formation of the sheet
    const x = r() * c.width, y = r() * c.height, R = (0.2 + r() * 0.5) * c.width, rg = g.createRadialGradient(x, y, 0, x, y, R);
    const a = 0.018 + r() * 0.03, dark = r() < 0.5; rg.addColorStop(0, dark ? `rgba(120,105,80,${a})` : `rgba(255,255,250,${a})`); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, c.width, c.height);
  }
  const n = Math.round((c.width * c.height) / 90);
  for (let i = 0; i < n; i++) {                                          // long bast fibres
    const x = r() * c.width, y = r() * c.height, L = 6 + r() * 34, a0 = r() * Math.PI * 2, bend = (r() - 0.5) * 0.9;
    g.strokeStyle = r() < 0.6 ? `rgba(110,95,70,${0.03 + r() * 0.05})` : `rgba(255,255,255,${0.05 + r() * 0.07})`;
    g.lineWidth = 0.35 + r() * 0.5; g.beginPath(); g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a0 + bend) * L * 0.5, y + Math.sin(a0 + bend) * L * 0.5, x + Math.cos(a0) * L, y + Math.sin(a0) * L); g.stroke();
  }
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;       // fine grain
  for (let i = 0; i < d.length; i += 4) { const e = (r() - 0.5) * 7; d[i] += e; d[i + 1] += e; d[i + 2] += e; }
  g.putImageData(img, 0, 0);
  return c;
}

function silk(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number) {
  g.fillStyle = SILK; g.fillRect(x, y, w, h);
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  const r = mulberry32(seed);
  g.globalAlpha = 0.09; g.strokeStyle = '#ffffff'; g.lineWidth = 0.5;               // weave
  for (let k = x; k < x + w; k += 2) { g.beginPath(); g.moveTo(k, y); g.lineTo(k, y + h); g.stroke(); }
  g.strokeStyle = '#4d6268';
  for (let k = y; k < y + h; k += 2) { g.beginPath(); g.moveTo(x, k); g.lineTo(x + w, k); g.stroke(); }
  g.globalAlpha = 0.1; g.fillStyle = SILK_D;                                          // faint cloud-scroll damask
  for (let i = 0; i < (w * h) / 900; i++) { const cx = x + r() * w, cy = y + r() * h, s = 3 + r() * 4; g.beginPath(); g.arc(cx, cy, s, Math.PI, 0); g.arc(cx + s * 1.4, cy, s * 0.6, Math.PI, 0); g.fill(); }
  g.restore();
}

/** One seal as its own canvas (device px). Deterministic per text. */
export function sealCanvas(text: string, style: 'zhu' | 'bai', size: number): HTMLCanvasElement {
  const S = Math.max(8, Math.round(size)), c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d')!, r = mulberry32([...text].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0);
  const col = `rgb(${SEAL[0]},${SEAL[1]},${SEAL[2]})`, m = S * 0.06, chars = [...text];
  g.fillStyle = col; g.strokeStyle = col;
  if (style === 'bai') { g.beginPath(); g.roundRect(m, m, S - 2 * m, S - 2 * m, S * 0.04); g.fill(); g.globalCompositeOperation = 'destination-out'; }
  else { g.lineWidth = S * 0.065; g.beginPath(); g.roundRect(m + g.lineWidth / 2, m + g.lineWidth / 2, S - 2 * m - g.lineWidth, S - 2 * m - g.lineWidth, S * 0.03); g.stroke(); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const inner = S - 2 * m - S * 0.14;
  if (chars.length >= 4) {                                               // 2×2, read right column top→bottom, then left
    g.font = `700 ${inner * 0.48}px ${F_SEAL}`;
    const q = inner * 0.25, pos = [[q, -q], [q, q], [-q, -q], [-q, q]];
    chars.slice(0, 4).forEach((ch, i) => g.fillText(ch, S / 2 + pos[i][0], S / 2 + pos[i][1] + S * 0.01));
  } else {
    const n = Math.max(1, chars.length); g.font = `700 ${Math.min(inner * 0.9, (inner / n) * 0.98)}px ${F_SEAL}`;
    chars.forEach((ch, i) => g.fillText(ch, S / 2, S / 2 + (i - (n - 1) / 2) * (inner / n) + S * 0.01));
  }
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < S * 1.4; i++) { g.globalAlpha = 0.25 + r() * 0.75; g.beginPath(); g.arc(r() * S, r() * S, r() * S * 0.012 + 0.3, 0, Math.PI * 2); g.fill(); }   // paste grain
  for (let i = 0; i < 6; i++) {                                          // chipped edges
    const side = Math.floor(r() * 4), t = m + r() * (S - 2 * m), d = S * (0.02 + r() * 0.04);
    const [x, y] = side === 0 ? [t, m] : side === 1 ? [S - m, t] : side === 2 ? [t, S - m] : [m, t];
    g.globalAlpha = 1; g.beginPath(); g.arc(x, y, d, 0, Math.PI * 2); g.fill();
  }
  g.globalCompositeOperation = 'destination-in';                           // uneven pressure
  const a = r() * Math.PI * 2, lg = g.createLinearGradient(S / 2 - Math.cos(a) * S / 2, S / 2 - Math.sin(a) * S / 2, S / 2 + Math.cos(a) * S / 2, S / 2 + Math.sin(a) * S / 2);
  lg.addColorStop(0, 'rgba(0,0,0,0.62)'); lg.addColorStop(0.5, 'rgba(0,0,0,0.92)'); lg.addColorStop(1, 'rgba(0,0,0,0.8)');
  g.globalAlpha = 1; g.fillStyle = lg; g.fillRect(0, 0, S, S);
  const out = document.createElement('canvas'); out.width = out.height = S;
  const o = out.getContext('2d')!; o.filter = `blur(${Math.max(0.3, S / 160)}px)`; o.drawImage(c, 0, 0);   // paste bleeds into fibres
  return out;
}

export class Scroll {
  private base: HTMLCanvasElement | null = null; private key = '';
  private seals = new Map<string, HTMLCanvasElement>();
  readonly canvas = document.createElement('canvas');
  sealRects: Array<{ x: number; y: number; s: number; seal: Seal }> = [];
  reset() { this.key = ''; }

  private buildBase(W: number, H: number) {
    const s = stripGeom(W, H), c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d')!, pw = s.paper.x1 - s.paper.x0, ph = s.paper.y1 - s.paper.y0;
    g.save(); g.shadowColor = 'rgba(20,30,34,0.35)'; g.shadowBlur = 0.008 * W; g.shadowOffsetX = 0.0016 * W; g.shadowOffsetY = 0.003 * H;
    g.fillStyle = SILK; g.fillRect(s.x0, s.y0 + s.rod, s.x1 - s.x0, s.y1 - s.y0 - 2 * s.rod); g.restore();
    silk(g, s.x0, s.y0 + s.rod, s.x1 - s.x0, s.y1 - s.y0 - 2 * s.rod, 3);
    g.drawImage(paperTexture(pw, ph, 11), s.paper.x0, s.paper.y0, pw, ph);
    g.strokeStyle = 'rgba(60,70,72,0.25)'; g.lineWidth = Math.max(0.6, W / 2400); g.strokeRect(s.paper.x0, s.paper.y0, pw, ph);
    // 惊燕: two ribbons hanging over the upper mounting
    const rw = 0.0052 * W, top = s.y0 + s.rod, bot = s.paper.y0 - 0.004 * H;
    for (const fx of [0.33, 0.67]) {
      const x = s.x0 + (s.x1 - s.x0) * fx - rw / 2;
      g.fillStyle = SILK_D; g.fillRect(x, top, rw, bot - top);
      g.strokeStyle = 'rgba(40,52,56,0.35)'; g.lineWidth = Math.max(0.5, W / 3200); g.strokeRect(x + 0.5, top, rw - 1, bot - top);
    }
    // rods: 天杆 at the top, 地杆 with its knobs (轴头) at the bottom
    const rod = (y: number, knobs: boolean) => {
      const x0 = s.x0 - (knobs ? 0.0085 * W : 0), x1 = s.x1 + (knobs ? 0.0085 * W : 0), lg = g.createLinearGradient(0, y, 0, y + s.rod * (knobs ? 1.9 : 1));
      lg.addColorStop(0, '#5b4a3e'); lg.addColorStop(0.45, ROD); lg.addColorStop(1, '#1f1914');
      g.fillStyle = lg; g.beginPath(); g.roundRect(x0, y, x1 - x0, s.rod * (knobs ? 1.9 : 1), s.rod * 0.6); g.fill();
      if (knobs) for (const x of [x0, x1 - 0.0085 * W]) { g.fillStyle = 'rgba(255,240,220,0.18)'; g.fillRect(x + 1, y + 1, 0.0085 * W - 2, s.rod * 0.45); }
    };
    rod(s.y0, false); rod(s.y1 - s.rod * 1.9, true);
    return c;
  }

  /** Redraw when the content or size changes. `lightMul` tints paper and silk (sun / lamp). */
  render(W: number, H: number, content: ScrollContent, now: number) {
    const key = `${W}x${H}|${content.columns.join('/')}|${content.seals.map(s => s.text + s.t0).join(',')}`;
    if (key === this.key && !content.seals.some(s => now - s.t0 < 0.9)) return false;
    this.key = key;
    if (!this.base || this.base.width !== W || this.base.height !== H) this.base = this.buildBase(W, H);
    this.canvas.width = W; this.canvas.height = H;
    const g = this.canvas.getContext('2d')!, s = stripGeom(W, H);
    g.clearRect(0, 0, W, H); g.drawImage(this.base, 0, 0);
    // columns, right to left
    const pw = s.paper.x1 - s.paper.x0, cs = Math.min(0.0158 * W, pw / 5.2), step = cs * 1.72;
    g.save(); g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = INK;
    content.columns.forEach((txt, i) => {
      const x = s.paper.x1 - cs * 1.15 - i * step; let y = s.paper.y0 + cs * 1.1;
      g.font = `600 ${i === 0 ? cs : cs * 0.94}px ${F_ZH}`; g.globalAlpha = i === 0 ? 0.88 : 0.8;
      for (const ch of txt) { if (ch === ' ') { y += cs * 0.7; continue; } g.fillText(ch, x, y); y += cs * 1.18; }
    });
    g.restore();
    // seal stack, bottom-left of the paper, newest lowest
    const size = Math.min(0.03 * W, pw * 0.3); this.sealRects = [];
    content.seals.slice(-8).forEach((seal, i, arr) => {
      const k = arr.length - 1 - i, x = s.paper.x0 + pw * 0.2, y = s.paper.y1 - size * 0.75 - k * size * 1.22;
      let c = this.seals.get(seal.text + seal.style + size); if (!c) { c = sealCanvas(seal.text, seal.style, size); this.seals.set(seal.text + seal.style + size, c); }
      const age = now - seal.t0, e = Math.min(1, Math.max(0, age / 0.8)), ease = 1 - (1 - e) ** 3;
      const sc = 1 + 0.07 * (1 - ease);
      g.save(); g.globalAlpha = ease; g.globalCompositeOperation = 'multiply';
      g.translate(x, y); g.scale(sc, sc); g.drawImage(c, -size / 2, -size / 2, size, size); g.restore();
      this.sealRects.push({ x, y, s: size, seal });
    });
    return true;
  }
}
