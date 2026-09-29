declare const __DEV__: boolean;
declare module '*.glsl' { const src: string; export default src; }

interface WEPropertyListener {
  applyUserProperties?: (props: Record<string, { value: unknown }>) => void;
  applyGeneralProperties?: (props: { fps?: number } & Record<string, unknown>) => void;
  setPaused?: (paused: boolean) => void;
}
interface Window {
  wallpaperPropertyListener?: WEPropertyListener;
  wallpaperRegisterAudioListener?: (cb: (bins: number[]) => void) => void;
  wallpaperRegisterMediaStatusListener?: (cb: (e: { enabled: boolean }) => void) => void;
  wallpaperRegisterMediaPropertiesListener?: (cb: (e: Record<string, string>) => void) => void;
  wallpaperRegisterMediaThumbnailListener?: (cb: (e: Record<string, string>) => void) => void;
  wallpaperRegisterMediaPlaybackListener?: (cb: (e: { state: number }) => void) => void;
  wallpaperRegisterMediaTimelineListener?: (cb: (e: { position: number; duration: number }) => void) => void;
}
