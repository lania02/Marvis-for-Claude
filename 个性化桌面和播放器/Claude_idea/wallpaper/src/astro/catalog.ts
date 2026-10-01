// The instrument's star catalogue (BSC5 extract, src/astro/bsc.json) precessed to the date, with names,
// and the 28 lodges (二十八宿) defined by their determinative stars (距星). Lodge extents are the modern 宿度:
// right-ascension spans between consecutive determinatives, in 古度 (a circle = 365¼ 度).
import bsc from './bsc.json';
import { precessJ2000, jdOf } from './precess';
import { BRIGHT_STARS } from './stars';

const mod = (x: number, m: number) => ((x % m) + m) % m;
export const GU = 365.25 / 360;                                  // 古度 per degree

export interface CatStar { hr: number; ra: number; dec: number; v: number; bayer: string; zh: string; la: string; lodge?: string }

// Chinese names and IAU names of the determinative stars (HR → [中文, IAU]); '' where the IAU has no name.
const DET_NAMES: Record<number, [string, string]> = {
  5056: ['角宿一', 'Spica'], 5315: ['亢宿一', 'Kang'], 5531: ['氐宿一', 'Zubenelgenubi'], 5944: ['房宿一', 'Fang'], 6084: ['心宿一', 'Alniyat'],
  6247: ['尾宿一', 'Xamidimura'], 6746: ['箕宿一', 'Alnasl'], 7039: ['斗宿一', ''], 7776: ['牛宿一', 'Dabih'], 7950: ['女宿一', 'Albali'],
  8232: ['虚宿一', 'Sadalsuud'], 8414: ['危宿一', 'Sadalmelik'], 8781: ['室宿一', 'Markab'], 39: ['壁宿一', 'Algenib'], 215: ['奎宿二', ''],
  553: ['娄宿一', 'Sheratan'], 801: ['胃宿一', ''], 1142: ['昴宿一', 'Electra'], 1409: ['毕宿一', 'Ain'], 1879: ['觜宿一', 'Meissa'],
  1852: ['参宿三', 'Mintaka'], 2286: ['井宿一', 'Tejat'], 3357: ['鬼宿一', ''], 3410: ['柳宿一', ''], 3748: ['星宿一', 'Alphard'],
  3903: ['张宿一', ''], 4287: ['翼宿一', 'Alkes'], 4662: ['轸宿一', 'Gienah'],
};

type Row = [number, number, number, number, number, number, string];
const ROWS = bsc.stars as Row[];
const LODGE_HR = bsc.lodges as [string, number][];

/** Names for BSC rows: determinatives first, then the bright-star list (matched by J2000 position within 0.3°). */
const NAMES = (() => {
  const m = new Map<number, [string, string]>(Object.entries(DET_NAMES).map(([k, v]) => [Number(k), v]));
  for (const b of BRIGHT_STARS) {
    let best = -1, bd = 0.3;
    for (const r of ROWS) { const d = Math.hypot((mod(r[1] - b.ra + 180, 360) - 180) * Math.cos((b.dec * Math.PI) / 180), r[2] - b.dec); if (d < bd) { bd = d; best = r[0]; } }
    if (best >= 0 && !m.has(best)) m.set(best, [b.zh, b.la]);
  }
  return m;
})();

export interface Lodge { zh: string; hr: number; ra: number; dec: number; span: number }
export interface Catalog { stars: CatStar[]; lodges: Lodge[]; day: number }

let cache: Catalog | null = null;

/** Stars and lodges for the date of `msUtc` (recomputed at most once per day: precession moves 0.00014°/day). */
export function catalogAt(msUtc: number): Catalog {
  const day = Math.floor(msUtc / 86400000);
  if (cache && cache.day === day) return cache;
  const jd = jdOf(day * 86400000 + 43200000);
  const stars: CatStar[] = ROWS.map(([hr, ra, dec, pmra, pmde, v, bayer]) => {
    const p = precessJ2000(ra, dec, pmra, pmde, jd), n = NAMES.get(hr);
    return { hr, ra: p.ra, dec: p.dec, v, bayer, zh: n ? n[0] : '', la: n ? n[1] : '' };
  });
  const byHr = new Map(stars.map(s => [s.hr, s]));
  const lodges = LODGE_HR.map(([zh, hr]) => { const s = byHr.get(hr)!; s.lodge = zh; return { zh, hr, ra: s.ra, dec: s.dec, span: 0 }; })
    .sort((a, b) => a.ra - b.ra);
  lodges.forEach((l, i) => { l.span = mod(lodges[(i + 1) % lodges.length].ra - l.ra, 360); });
  cache = { stars, lodges, day };
  return cache;
}

/** The lodge whose span contains right ascension `ra` (the lodge "entered"). */
export function lodgeOf(ra: number, lodges: Lodge[]): Lodge {
  let best = lodges[lodges.length - 1];
  for (const l of lodges) if (l.ra <= ra) best = l;
  return best;
}

/** Traditional coordinates: 入宿度 (古度 east of the lodge's determinative) and 去极度 (古度 from the north pole). */
export function ruSu(ra: number, dec: number, lodges: Lodge[]) {
  const l = lodgeOf(ra, lodges);
  return { lodge: l.zh, du: mod(ra - l.ra, 360) * GU, quji: (90 - dec) * GU };
}
