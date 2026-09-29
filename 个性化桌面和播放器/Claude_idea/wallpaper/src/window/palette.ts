// Design tokens (design plan §3.1), interpolated by sun altitude: day ≥ 9°, dusk ≈ −1°, night ≤ −9°.
import { sstep } from '../core/state';

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
type Pal = Record<'zen' | 'hor' | 'icon' | 'cloud' | 'roof' | 'roofHi' | 'dusk', number[]>;
const DAY: Pal = { zen: hex('#2F6682'), hor: hex('#7FA6A8'), icon: hex('#3F6E86'), cloud: hex('#EEF1EC'), roof: hex('#1D2327'), roofHi: hex('#36424B'), dusk: hex('#C79A6B') };
const DUSK: Pal = { zen: hex('#3A4E6A'), hor: hex('#9A8A7E'), icon: hex('#36506A'), cloud: hex('#E3C9AE'), roof: hex('#171C20'), roofHi: hex('#3A3B41'), dusk: hex('#D29A5E') };
const NIGHT: Pal = { zen: hex('#0E1824'), hor: hex('#1C2E44'), icon: hex('#122033'), cloud: hex('#2E4054'), roof: hex('#0A0E11'), roofHi: hex('#1C252C'), dusk: hex('#3A3040') };

export const C = {
  moon: hex('#EEF1EC'), ink: hex('#1D2327'), bronze: hex('#A38B5E'), dan: hex('#C9432E'), seal: hex('#9E3B30'),
  warm: hex('#E8B77A'), tide: hex('#58CBB9'), gold: hex('#B8975A'), duskGold: hex('#C79A6B'), frog: hex('#6F7D4E'), frogBelly: hex('#B9B98A'),
};

export function palAt(h: number): Pal {
  const [a, b, t] = h >= -1 ? [DUSK, DAY, sstep(-1, 9, h)] : [NIGHT, DUSK, sstep(-9, -1, h)];
  const o = {} as Pal;
  for (const k of Object.keys(a) as (keyof Pal)[]) o[k] = a[k].map((v, i) => v + (b[k][i] - v) * t);
  return o;
}
export const nightOf = (h: number) => 1 - sstep(-9, -2, h);
export const css = (c: number[], a = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
export const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
