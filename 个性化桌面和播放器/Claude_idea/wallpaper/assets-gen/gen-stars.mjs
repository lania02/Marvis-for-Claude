// Build-time: extract the instrument's star catalogue from the Yale Bright Star Catalogue (5th rev. ed.,
// Hoffleit & Warren 1991; VizieR V/50, downloaded to Claude_idea/tools/data/bsc5/ — not committed).
// Output: src/astro/bsc.json — stars with V ≤ 5.5 and |Dec| ≤ 47° (J2000), plus the 28 lodges'
// determinative stars (距星) resolved by Bayer/Flamsteed name. Fails loudly on any unresolved name.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, '../../tools/data/bsc5/catalog.gz');
const out = join(root, '../src/astro/bsc.json');
const VMAX = 5.5, DECMAX = 47;

const GREEK = { Alp: 'α', Bet: 'β', Gam: 'γ', Del: 'δ', Eps: 'ε', Zet: 'ζ', Eta: 'η', The: 'θ', Iot: 'ι', Kap: 'κ', Lam: 'λ', Mu: 'μ', Nu: 'ν', Xi: 'ξ', Omi: 'ο', Pi: 'π', Rho: 'ρ', Sig: 'σ', Tau: 'τ', Ups: 'υ', Phi: 'φ', Chi: 'χ', Psi: 'ψ', Ome: 'ω' };
const SUP = { 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };

const col = (s, a, b) => s.slice(a - 1, b);          // 1-based inclusive byte columns, as in the ReadMe
const num = s => (s.trim() === '' ? null : Number(s));

const rows = gunzipSync(readFileSync(src)).toString('latin1').split(/\r?\n/).filter(l => l.length > 100);
if (rows.length < 9000) throw new Error(`catalogue looks truncated: ${rows.length} rows`);

const all = [];
for (const l of rows) {
  const hr = num(col(l, 1, 4)), rah = num(col(l, 76, 77));
  if (rah === null) continue;                          // stars removed from the BSC have blank positions
  const ra = (rah + num(col(l, 78, 79)) / 60 + num(col(l, 80, 83)) / 3600) * 15;
  const dec = (col(l, 84, 84) === '-' ? -1 : 1) * (num(col(l, 85, 86)) + num(col(l, 87, 88)) / 60 + num(col(l, 89, 90)) / 3600);
  const flam = col(l, 5, 7).trim(), bayer = col(l, 8, 10).trim(), sup = col(l, 11, 11).trim(), con = col(l, 12, 14).trim();
  const name = bayer && GREEK[bayer] ? `${GREEK[bayer]}${SUP[sup] ?? ''} ${con}` : flam ? `${flam} ${con}` : '';
  all.push({ hr, ra, dec, pmra: num(col(l, 149, 154)) ?? 0, pmde: num(col(l, 155, 160)) ?? 0, v: num(col(l, 103, 107)), flam, bayer, sup, con, name });
}

// 二十八宿距星, traditional order starting from 角. Names as they appear in the BSC (Bayer + superscript, or Flamsteed).
// 参宿's determinative is δ Ori (Mintaka): with modern positions λ Ori (觜) lies east of it, which is why the Qing
// calendar reordered the pair as 参、觜 — sorting by right ascension reproduces that order at runtime.
const LODGES = [
  ['角', 'Alp', '', 'Vir'], ['亢', 'Kap', '', 'Vir'], ['氐', 'Alp', '2', 'Lib'], ['房', 'Pi', '', 'Sco'], ['心', 'Sig', '', 'Sco'],
  ['尾', 'Mu', '1', 'Sco'], ['箕', 'Gam', '2', 'Sgr'], ['斗', 'Phi', '', 'Sgr'], ['牛', 'Bet', '', 'Cap'], ['女', 'Eps', '', 'Aqr'],
  ['虚', 'Bet', '', 'Aqr'], ['危', 'Alp', '', 'Aqr'], ['室', 'Alp', '', 'Peg'], ['壁', 'Gam', '', 'Peg'], ['奎', 'Zet', '', 'And'],
  ['娄', 'Bet', '', 'Ari'], ['胃', '#35', '', 'Ari'], ['昴', '#17', '', 'Tau'], ['毕', 'Eps', '', 'Tau'], ['觜', 'Lam', '', 'Ori'],
  ['参', 'Del', '', 'Ori'], ['井', 'Mu', '', 'Gem'], ['鬼', 'The', '', 'Cnc'], ['柳', 'Del', '', 'Hya'], ['星', 'Alp', '', 'Hya'],
  ['张', 'Ups', '1', 'Hya'], ['翼', 'Alp', '', 'Crt'], ['轸', 'Gam', '', 'Crv'],
];
const lodges = LODGES.map(([zh, b, sup, con]) => {
  const hits = all.filter(s => s.con === con && (b.startsWith('#') ? s.flam === b.slice(1) : s.bayer === b && s.sup === sup));
  // a double catalogued as two HR entries under one name (e.g. λ Ori A/B): take the primary if it is clearly brighter
  hits.sort((p, q) => p.v - q.v);
  if (!hits.length || (hits.length > 1 && hits[1].v - hits[0].v < 1.5)) throw new Error(`距星 ${zh}: ${hits.length} matches for ${b}${sup} ${con}`);
  return [zh, hits[0].hr];
});
const need = new Set(lodges.map(l => l[1]));

const stars = all.filter(s => (s.v !== null && s.v <= VMAX && Math.abs(s.dec) <= DECMAX) || need.has(s.hr))
  .map(s => [s.hr, +s.ra.toFixed(4), +s.dec.toFixed(4), s.pmra, s.pmde, s.v, s.name]);

writeFileSync(out, JSON.stringify({
  source: 'Yale Bright Star Catalogue, 5th Revised Ed. (Hoffleit & Warren 1991), CDS VizieR V/50',
  fields: ['HR', 'RA J2000 (deg)', 'Dec J2000 (deg)', 'pmRA (arcsec/yr)', 'pmDE (arcsec/yr)', 'V', 'Bayer/Flamsteed'],
  filter: `V <= ${VMAX}, |Dec J2000| <= ${DECMAX} deg; all 28 determinative stars`,
  stars,
  lodges,
}));
console.log(`bsc.json: ${stars.length} stars, 28 lodges (${(readFileSync(out).length / 1024).toFixed(1)} KB)`);
for (const [zh, hr] of lodges) { const s = all.find(x => x.hr === hr); console.log(`  ${zh}宿 距星 HR ${hr} ${s.name} RA ${(s.ra / 15).toFixed(3)}h Dec ${s.dec.toFixed(2)} V ${s.v}`); }
const arc = all.find(s => s.hr === 5340); console.log(`check Arcturus HR 5340: pmRA ${arc.pmra} pmDE ${arc.pmde} (Hipparcos μα*=−1.093, μδ=−1.999)`);
