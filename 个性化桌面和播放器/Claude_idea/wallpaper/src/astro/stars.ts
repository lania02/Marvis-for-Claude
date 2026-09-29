// Bright stars (J2000, rounded). Shared by the window's night sky and the instrument (P5).
// The full Yale Bright Star Catalogue replaces this list once its download is approved (see P4 checkpoint).
export interface Star { ra: number; dec: number; mag: number; zh: string; la: string }
const S = (h: number, m: number, dec: number, mag: number, zh: string, la: string): Star => ({ ra: (h + m / 60) * 15, dec, mag, zh, la });
export const BRIGHT_STARS: Star[] = [
  S(6, 45.1, -16.72, -1.46, '天狼', 'Sirius'), S(6, 24.0, -52.70, -0.74, '老人', 'Canopus'), S(14, 39.6, -60.83, -0.27, '南门二', 'Rigil Kentaurus'),
  S(14, 15.7, 19.18, -0.05, '大角', 'Arcturus'), S(18, 36.9, 38.78, 0.03, '织女一', 'Vega'), S(5, 16.7, 46.0, 0.08, '五车二', 'Capella'),
  S(5, 14.5, -8.20, 0.13, '参宿七', 'Rigel'), S(7, 39.3, 5.22, 0.34, '南河三', 'Procyon'), S(1, 37.7, -57.24, 0.46, '水委一', 'Achernar'),
  S(5, 55.2, 7.41, 0.5, '参宿四', 'Betelgeuse'), S(14, 3.8, -60.37, 0.61, '马腹一', 'Hadar'), S(19, 50.8, 8.87, 0.77, '河鼓二', 'Altair'),
  S(12, 26.6, -63.1, 0.77, '十字架二', 'Acrux'), S(4, 35.9, 16.51, 0.85, '毕宿五', 'Aldebaran'), S(16, 29.4, -26.43, 0.96, '心宿二', 'Antares'),
  S(13, 25.2, -11.16, 0.97, '角宿一', 'Spica'), S(7, 45.3, 28.03, 1.14, '北河三', 'Pollux'), S(22, 57.6, -29.62, 1.16, '北落师门', 'Fomalhaut'),
  S(20, 41.4, 45.28, 1.25, '天津四', 'Deneb'), S(12, 47.7, -59.69, 1.25, '十字架三', 'Mimosa'), S(10, 8.4, 11.97, 1.35, '轩辕十四', 'Regulus'),
  S(7, 34.6, 31.89, 1.58, '北河二', 'Castor'), S(17, 33.6, -37.1, 1.62, '尾宿八', 'Shaula'), S(5, 25.1, 6.35, 1.64, '参宿五', 'Bellatrix'),
  S(5, 36.2, -1.2, 1.69, '参宿二', 'Alnilam'), S(5, 40.8, -1.94, 1.77, '参宿一', 'Alnitak'), S(9, 27.6, -8.66, 1.98, '星宿一', 'Alphard'),
  S(2, 7.2, 23.46, 2.0, '娄宿三', 'Hamal'), S(0, 8.4, 29.09, 2.06, '壁宿二', 'Alpheratz'), S(5, 32.0, -0.3, 2.23, '参宿三', 'Mintaka'),
  S(23, 4.8, 15.21, 2.49, '室宿一', 'Markab'), S(3, 47.5, 24.11, 2.87, '昴宿六', 'Alcyone'),
];

/** Meteor showers visible from the equator: peak nights (month 1–12, day) and radiant (RA°, Dec°). */
export const SHOWERS = [
  { name: '英仙座', month: 8, days: [12, 13], ra: 48, dec: 58, zhr: 100 },
  { name: '双子座', month: 12, days: [13, 14], ra: 112, dec: 33, zhr: 150 },
];
