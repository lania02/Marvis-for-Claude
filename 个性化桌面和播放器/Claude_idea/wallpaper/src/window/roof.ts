// The 端门 anchor roof as a Canvas2D silhouette (P4 refines it into a multi-channel SDF). Layout is in
// screen fractions (design plan §4) so it follows the icon zone and any aspect ratio.
import { C, css, mix } from './palette';

export const ROOF = { ridgeY: 0.80, band: 0.018, rx0: 0.345, rx1: 0.975, eaveY: 0.885, cx: 0.66 } as const;

/** Perch points in screen fractions: mast tops (for moment ①) and 20 spots along the ridge (for 止 / away). */
export function perchPoints() {
  const mastY = ROOF.ridgeY - 0.128;
  const masts = [[ROOF.rx0 + 0.012, mastY], [ROOF.rx1 - 0.012, mastY]] as [number, number][];
  const ridge: [number, number][] = [];
  for (let i = 0; i < 20; i++) ridge.push([i < 10 ? 0.375 + i * 0.025 : 0.705 + (i - 10) * 0.025, ROOF.ridgeY + 0.001]);
  return { masts, ridge };
}

export function drawRoof(g: CanvasRenderingContext2D, W: number, H: number, pal: { roof: number[]; roofHi: number[] }, glint = 0) {
  g.clearRect(0, 0, W, H);
  const ry = ROOF.ridgeY * H, band = ROOF.band * H, rx0 = ROOF.rx0 * W, rx1 = ROOF.rx1 * W, cx = ROOF.cx * W, eave = ROOF.eaveY * H, lw = Math.max(1, W / 2200);
  const roof = css(pal.roof), hi = pal.roofHi;
  // wall with the high windows (lit windows are drawn by the overlay)
  g.fillStyle = css(mix(pal.roof, [0, 0, 0], 0.25)); g.fillRect(0.31 * W, eave, 0.70 * W, H - eave);
  // roof slope with upturned eave corners
  g.fillStyle = roof; g.beginPath();
  g.moveTo(rx0, ry + band); g.lineTo(rx1, ry + band);
  g.quadraticCurveTo(1.0 * W, ry + band + 0.03 * H, 1.03 * W, eave - 0.024 * H);
  g.quadraticCurveTo(0.99 * W, eave + 0.004 * H, 0.95 * W, eave); g.lineTo(0.37 * W, eave);
  g.quadraticCurveTo(0.33 * W, eave + 0.004 * H, 0.29 * W, eave - 0.024 * H);
  g.quadraticCurveTo(0.32 * W, ry + band + 0.03 * H, rx0, ry + band); g.closePath(); g.fill();
  // 瓦垄 as heat-sink fins
  g.lineWidth = lw;
  for (let u = 0; u <= 1.0001; u += 1 / 96) {
    const xt = rx0 + 0.008 * W + (rx1 - rx0 - 0.016 * W) * u, xb = 0.35 * W + 0.62 * W * u;
    // heat-sink fins catch a low sun (it sets on the right): an anisotropic glint that exists only near sunrise/sunset
    const catchLight = glint * Math.pow(u, 1.5) * (0.6 + 0.4 * Math.sin(u * 190));
    g.strokeStyle = css(mix(hi, [0.85, 0.62, 0.36], Math.min(1, catchLight)), 0.55 + 0.35 * catchLight);
    g.beginPath(); g.moveTo(xt, ry + band); g.lineTo(xb, eave - 0.004 * H); g.stroke();
  }
  g.strokeStyle = css(C.bronze, 0.35); g.beginPath(); g.moveTo(0.37 * W, eave); g.lineTo(0.95 * W, eave); g.stroke();
  // 斗拱 rhythm under the eave
  g.fillStyle = css(hi, 0.4); for (let x = 0.34 * W; x < 0.98 * W; x += 0.012 * W) g.fillRect(x, eave + 0.003 * H, 0.006 * W, 0.007 * H);
  // ridge band + bronze conduit + ridge tiles
  g.fillStyle = css(mix(pal.roof, hi, 0.5)); g.fillRect(rx0, ry, rx1 - rx0, band);
  g.strokeStyle = css(C.bronze, 0.6); g.lineWidth = lw; g.beginPath(); g.moveTo(rx0, ry + band * 0.35); g.lineTo(rx1, ry + band * 0.35); g.stroke();
  g.fillStyle = css(hi, 0.45); for (let x = rx0; x < rx1; x += 0.006 * W) g.fillRect(x, ry + band * 0.55, lw, band * 0.4);
  // 鸱尾 with fin grooves, carrying phased-array masts
  const chiwei = () => {
    const bx = rx0 - 0.002 * W, top = ry - 0.09 * H;
    g.fillStyle = roof; g.beginPath(); g.moveTo(bx, ry + band);
    g.bezierCurveTo(bx - 0.006 * W, ry - 0.02 * H, bx - 0.009 * W, ry - 0.06 * H, bx + 0.004 * W, top + 0.008 * H);
    g.bezierCurveTo(bx + 0.012 * W, top - 0.004 * H, bx + 0.03 * W, top + 0.002 * H, bx + 0.036 * W, top + 0.022 * H);
    g.bezierCurveTo(bx + 0.033 * W, top + 0.02 * H, bx + 0.029 * W, top + 0.021 * H, bx + 0.026 * W, top + 0.026 * H);
    g.bezierCurveTo(bx + 0.02 * W, top + 0.034 * H, bx + 0.024 * W, ry - 0.03 * H, bx + 0.03 * W, ry - 0.012 * H);
    g.lineTo(bx + 0.034 * W, ry + band); g.closePath(); g.fill();
    g.strokeStyle = css(C.bronze, 0.5); g.lineWidth = lw;
    g.beginPath(); g.moveTo(bx + 0.022 * W, ry - 0.004 * H); g.bezierCurveTo(bx + 0.014 * W, ry - 0.03 * H, bx + 0.008 * W, ry - 0.06 * H, bx + 0.014 * W, top + 0.012 * H); g.bezierCurveTo(bx + 0.02 * W, top + 0.006 * H, bx + 0.028 * W, top + 0.012 * H, bx + 0.031 * W, top + 0.02 * H); g.stroke();
    for (let k = 0; k < 6; k++) { const yy = ry - 0.012 * H - k * 0.011 * H, xx = bx - 0.0065 * W + k * 0.0006 * W; g.beginPath(); g.moveTo(xx, yy); g.lineTo(xx - 0.004 * W, yy - 0.004 * H); g.stroke(); }
    const mx = rx0 + 0.012 * W; g.strokeStyle = roof; g.lineWidth = Math.max(1.5, 0.0022 * W); g.beginPath(); g.moveTo(mx, top + 0.004 * H); g.lineTo(mx, ry - 0.124 * H); g.stroke();
    g.save(); g.translate(mx, ry - 0.126 * H); g.rotate(-0.18); g.fillStyle = roof; g.fillRect(-0.011 * W, -0.004 * H, 0.022 * W, 0.008 * H);
    g.strokeStyle = css(C.bronze, 0.7); g.lineWidth = lw; g.strokeRect(-0.011 * W, -0.004 * H, 0.022 * W, 0.008 * H);
    g.globalAlpha = 0.45; for (let k = 1; k < 5; k++) { const x = -0.011 * W + k * 0.0044 * W; g.beginPath(); g.moveTo(x, -0.004 * H); g.lineTo(x, 0.004 * H); g.stroke(); } g.restore();
  };
  chiwei(); g.save(); g.translate(2 * cx, 0); g.scale(-1, 1); chiwei(); g.restore();
  // anchor block (the tether leaves from its top)
  g.fillStyle = roof; g.fillRect(cx - 0.018 * W, ry - 0.012 * H, 0.036 * W, 0.012 * H + band); g.fillRect(cx - 0.011 * W, ry - 0.026 * H, 0.022 * W, 0.015 * H);
  g.strokeStyle = css(C.bronze, 0.7); g.lineWidth = lw;
  g.beginPath(); g.moveTo(cx - 0.018 * W, ry - 0.006 * H); g.lineTo(cx + 0.018 * W, ry - 0.006 * H); g.moveTo(cx - 0.011 * W, ry - 0.019 * H); g.lineTo(cx + 0.011 * W, ry - 0.019 * H); g.stroke();
}
