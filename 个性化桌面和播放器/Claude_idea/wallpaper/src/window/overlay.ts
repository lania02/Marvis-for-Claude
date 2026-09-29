// 2D overlay for the window: instruments etched on the glass (unit circle / dark sun, recovery rings,
// H1 ink stroke, develop readouts) and the living roof details (anchor lamps, eco-pod + sentinel frog,
// agent windows), plus deep-night dimming. Drawn on a transparent canvas above the WebGL canvas.
import { C, css, mix } from './palette';
import { ROOF } from './roof';

export const DIAL = { x: 0.915, y: 0.13, r: 0.032 } as const;
export const POD = { x: 0.885, y: 0.853 } as const;
const F_MONO = '"IBM Plex Mono",Consolas,monospace';

export interface Ring { x: number; y: number; t0: number; tau: number }
export interface OverlayState {
  t: number; night: number; flood: number; dim: number; focus: boolean;
  lambda: number; lambdaArg: number; valid: boolean; dark: number; h1: number; h1Visible: boolean;
  develop: boolean; readouts: string[]; rings: Ring[]; roofCol: number[];
  frog: { blink: number; look: number; moonWatch: number; scarf: boolean }; agents: Array<number | 'dan'> | null; icons: boolean; clock: string;
}

export function drawOverlay(g: CanvasRenderingContext2D, W: number, H: number, s: OverlayState, hist: Array<[number, number]>) {
  const lw = Math.max(1, W / 1800);
  // ---- anchor lamps (come on one by one with the floodlights)
  const ax = ROOF.cx * W, ay = (ROOF.ridgeY - 0.026) * H;
  for (let k = 0; k < 4; k++) { const on = Math.min(1, Math.max(0, (s.flood - 0.2 * k) / 0.2)); g.fillStyle = css(on > 0.05 ? C.warm : C.bronze, 0.35 + 0.65 * on); g.beginPath(); g.arc(ax + (k - 1.5) * 0.0065 * W, ay + 0.002 * H, Math.max(1.1, W / 1300), 0, Math.PI * 2); g.fill(); }
  // ---- eco-pod and sentinel frog
  const cx = POD.x * W, cy = POD.y * H, w = 0.03 * W, h = 0.045 * H;
  g.fillStyle = css(s.roofCol); g.fillRect(cx - w * 0.62, cy + h * 0.46, w * 1.24, h * 0.14);
  roundRect(g, cx - w / 2, cy - h / 2, w, h, w * 0.42); g.fillStyle = css(C.warm, 0.22 + 0.28 * s.night); g.fill(); g.strokeStyle = css(C.bronze, 0.85); g.lineWidth = lw; g.stroke();
  if (s.night > 0.2) { const R = 0.04 * W, rg = g.createRadialGradient(cx, cy, 0, cx, cy, R); rg.addColorStop(0, css(C.warm, 0.18 * s.night)); rg.addColorStop(1, css(C.warm, 0)); g.fillStyle = rg; g.fillRect(cx - R, cy - R, 2 * R, 2 * R); }
  g.fillStyle = 'rgba(70,92,58,.85)'; g.beginPath(); g.ellipse(cx, cy + h * 0.42, w * 0.44, h * 0.08, 0, 0, Math.PI * 2); g.fill();      // moss floor
  g.strokeStyle = 'rgba(95,120,80,.85)'; g.lineWidth = Math.max(1, W / 1600);                                                           // fern with leaflets
  g.beginPath(); g.moveTo(cx - w * 0.25, cy + h * 0.42); g.quadraticCurveTo(cx - w * 0.34, cy + h * 0.08, cx - w * 0.16, cy - h * 0.1); g.stroke();
  for (let k = 1; k < 6; k++) { const t = k / 6, fx = cx - w * (0.25 + 0.06 * Math.sin(t * 3)), fy = cy + h * (0.42 - 0.5 * t); g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx - w * 0.08 * (1 - t), fy - h * 0.04); g.moveTo(fx, fy); g.lineTo(fx + w * 0.06 * (1 - t), fy - h * 0.05); g.stroke(); }
  for (let k = 0; k < 7; k++) {                                                                                                       // condensation; one bead slides down now and then
    const sx = cx - w * 0.36 + ((k * 37) % 70) / 70 * w * 0.72, slide = k === Math.floor(s.t / 97) % 7 ? ((s.t % 97) / 97) : 0;
    const sy = cy - h * 0.38 + ((k * 53) % 60) / 60 * h * 0.5 + slide * h * 0.45;
    g.fillStyle = 'rgba(238,241,236,.35)'; g.beginPath(); g.arc(sx, sy, Math.max(0.6, W / 2400), 0, Math.PI * 2); g.fill();
  }
  frog(g, cx + w * 0.05, cy + h * 0.24, 0.0072 * W, s);
  // ---- agent windows: warm = on duty, 丹 = waiting for you (the only glowing warm saturated colour)
  const y0 = 0.905 * H, wh = 0.024 * H, ww = 0.013 * W;
  if (!s.agents) {                                   // Hub not connected: all windows dark, a grey hollow ring in the last one
    for (let i = 0; i < 12; i++) { const x = (0.405 + i * 0.047) * W; g.fillStyle = css(mix(s.roofCol, [0, 0, 0], 0.4)); g.fillRect(x - 1, y0 - 1, ww + 2, wh + 2); }
    const x = (0.405 + 11 * 0.047) * W + ww / 2; g.strokeStyle = 'rgba(150,160,165,.6)'; g.lineWidth = Math.max(1, W / 1800); g.beginPath(); g.arc(x, y0 + wh / 2, ww * 0.3, 0, Math.PI * 2); g.stroke();
  } else s.agents.forEach((v, i) => {
    const x = (0.405 + i * 0.047) * W; g.fillStyle = css(mix(s.roofCol, [0, 0, 0], 0.4)); g.fillRect(x - 1, y0 - 1, ww + 2, wh + 2);
    if (v === 'dan') { const b = 0.55 + 0.3 * Math.sin(2 * Math.PI * 0.1 * s.t); g.fillStyle = css(C.dan, b); g.fillRect(x, y0, ww, wh); }
    else if (v) { g.fillStyle = css(C.warm, v * (0.35 + 0.55 * s.night) * (s.focus ? 0.25 : 1)); g.fillRect(x, y0, ww, wh); }
  });
  // ---- H1 ink: one stroke under the flock, its length = persistence of the ring's hole
  if (s.h1Visible && s.h1 > 0.05) {
    // 飞白: a dry-brush stroke — many thin hairs with gaps where the brush runs dry toward the tail
    const L = 0.2 * W * Math.min(1, s.h1 / 6), x0 = ROOF.cx * W - L / 2, y = 0.615 * H, th = 0.007 * H, ink = s.night > 0.5 ? C.moon : C.ink;
    for (let k = 0; k < 14; k++) {
      const off = (k / 13 - 0.5) * th * 1.6, dry = (k * 0.618) % 1;
      g.strokeStyle = css(ink, (s.night > 0.5 ? 0.35 : 0.5) * (1 - 0.5 * Math.abs(k / 13 - 0.5)));
      g.lineWidth = Math.max(0.7, th / 7);
      for (let seg = 0; seg < 10; seg++) {
        const a = seg / 10, b = (seg + 1) / 10; if (a > 0.45 && ((seg + k) % 3 === 0) && dry > 0.35) continue;     // dry gaps
        const bend = (u: number) => y + off * (1 - 0.6 * u) - Math.sin(u * Math.PI) * th * 0.6;
        g.beginPath(); g.moveTo(x0 + L * a, bend(a)); g.lineTo(x0 + L * b, bend(b)); g.stroke();
      }
    }
  }
  // ---- recovery rings: a bronze hairline that closes as the flock recovers (closure time = tau_hat)
  for (const r of s.rings) {
    const age = s.t - r.t0, close = r.tau, p = Math.min(1, age / close), pe = 1 - (1 - p) * (1 - p), fade = 1 - Math.min(1, Math.max(0, (age - close - 0.5) / 0.8));
    const R = 0.026 * W * (0.85 + 0.15 * Math.min(1, age / 0.35));
    g.lineWidth = lw; g.strokeStyle = css(C.bronze, 0.18 * fade); g.beginPath(); g.arc(r.x, r.y, R, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = css(mix(C.bronze, C.moon, 0.3), 0.9 * fade); g.beginPath(); g.arc(r.x, r.y, R, -Math.PI / 2, -Math.PI / 2 + pe * Math.PI * 2); g.stroke();
    g.fillStyle = css(C.ink, 0.7 * fade); g.beginPath(); g.arc(r.x, r.y - R, lw * 1.2, 0, Math.PI * 2); g.fill();
  }
  // ---- the unit circle etched on the window glass; dark sun when the flock has gone
  const dx = DIAL.x * W, dy = DIAL.y * H, dr = DIAL.r * W, dark = s.dark;
  g.fillStyle = `rgba(10,20,28,${0.14 + 0.1 * s.night})`; g.beginPath(); g.arc(dx, dy, dr, 0, Math.PI * 2); g.fill();
  if (dark > 0.01) {
    const cr = g.createRadialGradient(dx, dy, dr * 0.96, dx, dy, dr * 1.45); cr.addColorStop(0, css(C.duskGold, 0.75 * dark * (0.95 + 0.05 * Math.sin(s.t * 1.3)))); cr.addColorStop(1, css(C.duskGold, 0));
    g.fillStyle = cr; g.beginPath(); g.arc(dx, dy, dr * 1.45, 0, Math.PI * 2); g.fill();
    // 墨入水: ink blooms outward from the centre in soft lobes and fills the disc
    g.save(); g.beginPath(); g.arc(dx, dy, dr, 0, Math.PI * 2); g.clip();
    for (let k = 0; k < 9; k++) {
      const ang = k * 2.39996, reach = dr * Math.min(1.1, dark * (0.55 + 0.6 * ((k * 0.37) % 1))), cxk = dx + Math.cos(ang) * reach * 0.35, cyk = dy + Math.sin(ang) * reach * 0.35;
      const rg = g.createRadialGradient(cxk, cyk, 0, cxk, cyk, reach); rg.addColorStop(0, `rgba(11,15,18,${0.5 * dark})`); rg.addColorStop(0.7, `rgba(11,15,18,${0.35 * dark})`); rg.addColorStop(1, 'rgba(11,15,18,0)');
      g.fillStyle = rg; g.fillRect(dx - dr, dy - dr, 2 * dr, 2 * dr);
    }
    g.fillStyle = `rgba(11,15,18,${Math.max(0, dark - 0.6) * 2.2})`; g.fillRect(dx - dr, dy - dr, 2 * dr, 2 * dr);
    g.restore();
  }
  g.strokeStyle = css(dark > 0.5 ? C.duskGold : C.bronze, 0.95); g.lineWidth = lw * 1.2; g.beginPath(); g.arc(dx, dy, dr, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = css(C.bronze, 0.3); g.lineWidth = lw; g.beginPath(); g.arc(dx, dy, dr * 0.5, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(dx - dr, dy); g.lineTo(dx + dr, dy); g.moveTo(dx, dy - dr); g.lineTo(dx, dy + dr); g.stroke();
  g.strokeStyle = css(C.bronze, 0.7); for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, l = k % 6 === 0 ? 0.12 : 0.06; g.beginPath(); g.moveTo(dx + Math.cos(a) * dr, dy + Math.sin(a) * dr); g.lineTo(dx + Math.cos(a) * dr * (1 + l), dy + Math.sin(a) * dr * (1 + l)); g.stroke(); }
  if (s.valid && Number.isFinite(s.lambda) && dark < 0.5) {
    hist.forEach(([m, a], i) => { g.fillStyle = css(C.moon, 0.08 + (0.3 * i) / hist.length); for (const sg of [1, -1]) { g.beginPath(); g.arc(dx + dr * m * Math.cos(a), dy - sg * dr * m * Math.sin(a), lw * 0.9, 0, Math.PI * 2); g.fill(); } });
    g.fillStyle = css(C.moon, 0.95); for (const sg of [1, -1]) { g.beginPath(); g.arc(dx + dr * s.lambda * Math.cos(s.lambdaArg), dy - sg * dr * s.lambda * Math.sin(s.lambdaArg), lw * 2, 0, Math.PI * 2); g.fill(); }
  } else if (dark < 0.5) { g.setLineDash([lw * 3, lw * 3]); g.strokeStyle = css(C.moon, 0.5); g.beginPath(); g.arc(dx, dy, dr * 0.28, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); }
  if (s.develop) {
    g.font = `${Math.max(10, 0.0085 * W)}px ${F_MONO}`; g.textAlign = 'right'; g.fillStyle = css(C.moon, 0.9);
    s.readouts.forEach((line, i) => g.fillText(line, dx - dr * 1.35, dy - dr * 0.55 + i * 0.024 * H));
  }
  if (s.icons) icons(g, W, H, s.clock);
  if (s.dim > 0) { g.fillStyle = `rgba(0,0,0,${0.4 * s.dim})`; g.fillRect(0, 0, W, H); }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function frog(g: CanvasRenderingContext2D, x: number, y: number, s: number, st: OverlayState) {
  const asleep = st.focus, blink = asleep || st.frog.blink > 0.5 || (st.t % 6.3) < 0.14;
  g.save(); g.translate(x, y); g.rotate(st.frog.moonWatch * 0.06 * Math.sin(st.t * 0.9));
  g.fillStyle = css(C.frog); g.beginPath(); g.ellipse(-s * 0.95, s * 0.35, s * 0.42, s * 0.26, 0.3, 0, Math.PI * 2); g.ellipse(s * 0.95, s * 0.35, s * 0.42, s * 0.26, -0.3, 0, Math.PI * 2); g.fill();
  const breath = 1 + 0.04 * Math.sin(st.t * Math.PI);      // vocal-sac breathing, 0.5 Hz
  g.beginPath(); g.ellipse(0, 0, s * 1.05, s * 0.68 * breath, 0, 0, Math.PI * 2); g.fill();
  g.fillStyle = css(C.frogBelly, 0.8); g.beginPath(); g.ellipse(0, s * 0.25, s * 0.6 * breath, s * 0.36 * breath, 0, 0, Math.PI * 2); g.fill();
  for (const sx of [-1, 1]) {
    const ex = sx * s * 0.48, ey = -s * 0.5; g.fillStyle = css(C.frog); g.beginPath(); g.arc(ex, ey, s * 0.3, 0, Math.PI * 2); g.fill();
    if (blink) { g.strokeStyle = 'rgb(40,45,30)'; g.lineWidth = Math.max(1, s * 0.09); g.beginPath(); g.arc(ex, ey - s * 0.02, s * 0.17, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke(); }
    else { g.fillStyle = 'rgb(232,226,200)'; g.beginPath(); g.arc(ex, ey, s * 0.2, 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgb(25,28,22)'; g.beginPath(); g.arc(ex + st.frog.look * s * 0.08, ey, s * 0.1, 0, Math.PI * 2); g.fill(); }
  }
  g.restore();
}

const ICON_NAMES = ['此电脑', '回收站', '论文草稿', '申请材料', '会议纪要', '个人网站', '素材库', '工具箱', '学习资料', '项目文档', '财务', '证件', '数据集', '投资备忘录', '翻译器', '房源', '阅读', '实验记录', '代码', '前端和交互', '简历', '图片', '下载', '截图', '研究笔记', '课程', '基金申请', '合同', '报销', '旅行', '设计稿', '演示文稿', '访谈记录', '政策简报', 'Substack', 'Zotero', 'R 项目', 'Python', 'Docker', 'VS Code', 'Chrome', 'Telegram', 'Zoom', 'PDF 阅读器', '壁纸', '待整理'];
function icons(g: CanvasRenderingContext2D, W: number, H: number, clock: string) {
  const cw = 0.045 * W, ch = 0.093 * H, iw = 0.02 * W, fs = Math.max(9, 0.0056 * W);
  g.save(); g.font = `${fs}px "Microsoft YaHei",sans-serif`; g.textAlign = 'center';
  ICON_NAMES.forEach((n, k) => { const col = (k / 10) | 0, row = k % 10, x = 0.008 * W + col * cw + cw / 2, y = 0.012 * H + row * ch;
    g.fillStyle = k < 2 ? '#9DB8D6' : '#F2C94C'; roundRect(g, x - iw / 2, y + iw * 0.15, iw, iw * 0.72, iw * 0.08); g.fill();
    g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 2; g.fillStyle = '#FFF'; g.fillText(n, x, y + iw * 0.9 + fs * 1.05); g.shadowBlur = 0; });
  const tb = 0.045 * H; g.fillStyle = 'rgba(238,240,242,0.86)'; g.fillRect(0, H - tb, W, tb);
  g.fillStyle = '#1D2327'; g.font = `${fs}px ${F_MONO}`; g.textAlign = 'right'; g.fillText(clock, W - 0.012 * W, H - tb / 2 + fs * 0.35);
  g.restore();
}
