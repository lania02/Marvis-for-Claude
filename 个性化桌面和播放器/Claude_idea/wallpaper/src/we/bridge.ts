// Wallpaper Engine → typed events. WE requires listeners to be registered immediately at script load
// (not in onload/setTimeout), so `installBridge` must run synchronously from the top of main.ts.
export type WEEvent =
  | { type: 'audio'; bins: Float32Array }
  | { type: 'media-status'; enabled: boolean }
  | { type: 'media-props'; props: Record<string, string> }
  | { type: 'media-thumb'; thumb: Record<string, string> }
  | { type: 'media-playback'; state: number }
  | { type: 'media-timeline'; position: number; duration: number }
  | { type: 'props'; props: Record<string, unknown> }
  | { type: 'general'; fps?: number }
  | { type: 'paused'; paused: boolean };

type Handler = (e: WEEvent) => void;
const handlers: Handler[] = [];
export const onWE = (h: Handler) => { handlers.push(h); };
const emit = (e: WEEvent) => { for (const h of handlers) h(e); };

export function installBridge(): { hasWE: boolean } {
  const w = window;
  const bins = new Float32Array(128);
  w.wallpaperRegisterAudioListener?.(a => {
    for (let i = 0; i < 128; i++) bins[i] = Math.min(1, a[i] ?? 0);
    emit({ type: 'audio', bins });
  });
  w.wallpaperRegisterMediaStatusListener?.(e => emit({ type: 'media-status', enabled: e.enabled }));
  w.wallpaperRegisterMediaPropertiesListener?.(e => emit({ type: 'media-props', props: e }));
  w.wallpaperRegisterMediaThumbnailListener?.(e => emit({ type: 'media-thumb', thumb: e }));
  w.wallpaperRegisterMediaPlaybackListener?.(e => emit({ type: 'media-playback', state: e.state }));
  w.wallpaperRegisterMediaTimelineListener?.(e => emit({ type: 'media-timeline', position: e.position, duration: e.duration }));
  w.wallpaperPropertyListener = {
    applyUserProperties: p => {
      const flat: Record<string, unknown> = {};
      for (const k in p) flat[k] = p[k]?.value;
      emit({ type: 'props', props: flat });
    },
    applyGeneralProperties: p => emit({ type: 'general', fps: p.fps }),
    setPaused: paused => emit({ type: 'paused', paused }),
  };
  return { hasWE: typeof w.wallpaperRegisterAudioListener === 'function' };
}
