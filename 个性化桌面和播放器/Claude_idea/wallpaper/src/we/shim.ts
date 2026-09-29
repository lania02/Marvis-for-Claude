// Dev-only stand-in for Wallpaper Engine in a plain browser. Installs the same global hooks WE provides,
// driven by a synthetic 108 BPM track, so the bridge code path is identical in dev and in WE.
export function installShim(): void {
  const w = window;
  if (typeof w.wallpaperRegisterAudioListener === 'function') return;
  let audioCb: ((b: number[]) => void) | null = null;
  w.wallpaperRegisterAudioListener = cb => { audioCb = cb; };
  w.wallpaperRegisterMediaStatusListener = cb => setTimeout(() => cb({ enabled: true }), 0);
  w.wallpaperRegisterMediaPropertiesListener = cb => setTimeout(() => cb({ title: '上元（演示）', artist: '锚站', albumTitle: '' }), 0);
  w.wallpaperRegisterMediaThumbnailListener = () => {};
  w.wallpaperRegisterMediaPlaybackListener = cb => setTimeout(() => cb({ state: 1 }), 0);
  w.wallpaperRegisterMediaTimelineListener = () => {};
  const t0 = performance.now();
  setInterval(() => {
    if (!audioCb) return;
    const t = (performance.now() - t0) / 1000, beat = 60 / 108, ph = (t % beat) / beat;
    const energy = (t % 48) < 10 ? 0.25 : (t % 48) < 34 ? 0.9 : 0.45;
    const kick = Math.exp(-ph * 7) * energy, bins: number[] = new Array(128);
    for (let i = 0; i < 64; i++) {
      const v = i < 6 ? 0.3 * energy + 0.7 * kick : energy * 0.4 * Math.exp(-i / 30) * (0.7 + 0.3 * Math.sin(t * 3 + i));
      bins[i] = v; bins[64 + i] = v * 0.95;
    }
    audioCb(bins);
  }, 1000 / 30);
  queueMicrotask(() => w.wallpaperPropertyListener?.applyGeneralProperties?.({ fps: 30 }));
}
