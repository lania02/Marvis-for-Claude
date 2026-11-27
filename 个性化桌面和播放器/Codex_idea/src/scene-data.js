// Deterministic geometry: four-dimensional annular fibres, not physical cosmology.
export function createRandom(seed = 73029) {
  let state = seed >>> 0;
  return () => { state += 0x6D2B79F5; let n = state; n = Math.imul(n ^ n >>> 15, n | 1); n ^= n + Math.imul(n ^ n >>> 7, n | 61); return ((n ^ n >>> 14) >>> 0) / 4294967296; };
}
export function createSceneData(count = 72000, seed = 73029) {
  const random = createRandom(seed), data = new Float32Array(count * 8);
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(1e-8, random()))) * Math.cos(6.283185307 * random());
  for (let i = 0; i < count; i++) {
    const k = i * 8, star = i % 29 === 0;
    if (star) {
      data[k] = random() * 2 - 1; data[k + 1] = random() * 2 - 1;
      data[k + 2] = random(); data[k + 3] = random();
      data[k + 4] = 0.16 + Math.pow(random(), 5) * 0.84;
      data[k + 5] = random() < 0.018 ? 4 + random() * 5 : 0.65 + random() * 1.25;
      data[k + 6] = 1; data[k + 7] = random();
    } else {
      const radius = random() < 0.76 ? Math.min(2.95, Math.max(.48, 1.64 + normal() * .41)) : .47 + Math.pow(random(), .8) * 2.5;
      data[k] = random() * Math.PI * 2; data[k + 1] = radius;
      data[k + 2] = random() * Math.PI * 2;
      data[k + 3] = Math.max(-2.3, Math.min(2.3, normal()));
      data[k + 4] = .10 + Math.pow(random(), 2.8) * .8;
      data[k + 5] = .6 + random() * 1.45;
      data[k + 6] = 0; data[k + 7] = random();
    }
  }
  return data;
}
export const QUALITY = Object.freeze({
  quiet: { particles: 30000, pixels: 700000, dpr: 1, fps: 24 },
  balanced: { particles: 72000, pixels: 1400000, dpr: 1.35, fps: 30 },
  high: { particles: 125000, pixels: 2600000, dpr: 1.65, fps: 40 },
});
