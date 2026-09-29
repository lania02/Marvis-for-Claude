// State axes and the conflict-priority table (design plan §5). Everything here is a pure function of
// inputs so every combination can be unit-tested. Sky follows the sun; human rhythm follows the clock.
export const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export type Freshness = 'gaze' | 'watch' | 'idle' | 'away';
export type FlockPhase = 'mill' | 'near' | 'departing' | 'gone' | 'returning';

/** Deep-night dimming weight, by the clock (01:00–05:00, 10-min ramps). */
export const deepNight = (minute: number) => sstep(60, 70, minute) * (1 - sstep(300, 310, minute));
const inDeepNight = (minute: number) => minute >= 60 && minute < 300;

/** Interaction freshness. It measures how recent wallpaper input is — not whether you are present. */
export function freshness(lastInputAgoS: number, minute: number, powerSave = false): Freshness {
  if (powerSave || (inDeepNight(minute) && lastInputAgoS >= 2700)) return 'away';
  if (lastInputAgoS < 120) return 'gaze';
  if (lastInputAgoS < 900) return 'watch';
  return 'idle';
}
export const FPS: Record<Freshness, number> = { gaze: 30, watch: 20, idle: 15, away: 2 };

/** Night departure only happens while you are away: clock ≥ 02:00 (before dawn) and ≥ 45 min without input. */
export const nightDepartureGate = (minute: number, lastInputAgoS: number, sunAlt: number) => minute >= 120 && minute < 360 && sunAlt < -6 && lastInputAgoS >= 2700;

export interface Inputs {
  paused: boolean; focus: boolean; freshness: Freshness; phase: FlockPhase;
  sunsetMoment: boolean;           // inside the sunset choreography window
  music: boolean;
}
export interface Resolved {
  render: boolean; fps: number;
  perchRidge: boolean;             // all cranes settle on the ridge (止 or away)
  paint: boolean;                  // sunset composition field may act
  collapseAllowed: boolean;        // crossing c+ may start a departure
  metricsValid: boolean;           // enough cranes flying to measure
  musicDrives: boolean;
}

/** Priority: paused > focus > away > sunset moment > flock phase > music (music only tunes parameters). */
export function resolve(i: Inputs): Resolved {
  if (i.paused) return { render: false, fps: 0, perchRidge: false, paint: false, collapseAllowed: false, metricsValid: false, musicDrives: false };
  const settled = i.focus || i.freshness === 'away';
  const airborne = i.phase === 'mill' || i.phase === 'near';
  return {
    render: true,
    fps: i.music ? 30 : FPS[i.freshness],
    perchRidge: settled && airborne,
    paint: !settled && i.sunsetMoment && airborne,
    collapseAllowed: !settled && airborne,
    metricsValid: !settled && airborne,
    musicDrives: !settled,
  };
}

/** Attention budget: automatic salient events ≤ 6/day and ≥ 45 min apart; sunset is always allowed but counts. */
export type Salient = 'sunset' | 'firstNote' | 'auspice' | 'returnFull';
export class AttentionBudget {
  private log: Array<{ kind: Salient; t: number }> = [];
  constructor(private store: Pick<Storage, 'getItem' | 'setItem'> | null = null, private key = 'metastable.budget') {
    try { const raw = store?.getItem(key); if (raw) this.log = JSON.parse(raw); } catch { this.log = []; }
  }
  private day(t: number) { return Math.floor((t + 8 * 3600e3) / 86400e3); }         // CST calendar day
  allow(kind: Salient, t: number): boolean {
    const today = this.log.filter(e => this.day(e.t) === this.day(t));
    if (kind === 'sunset') return true;
    if (today.length >= 6) return false;
    const last = today.reduce((m, e) => Math.max(m, e.t), -Infinity);
    if (t - last < 45 * 60e3) return false;
    const perKind: Partial<Record<Salient, number>> = { firstNote: 2, auspice: 2, returnFull: 2 };
    return today.filter(e => e.kind === kind).length < (perKind[kind] ?? 6);
  }
  record(kind: Salient, t: number) {
    this.log = [...this.log.filter(e => this.day(e.t) >= this.day(t) - 1), { kind, t }];
    try { this.store?.setItem(this.key, JSON.stringify(this.log)); } catch { /* history may be lost; treated as a new day */ }
  }
}
