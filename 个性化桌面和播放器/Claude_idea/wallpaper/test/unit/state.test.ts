import { describe, expect, it } from 'vitest';
import { resolve, freshness, nightDepartureGate, deepNight, AttentionBudget, Inputs, FlockPhase, Freshness } from '../../src/core/state';

const base: Inputs = { paused: false, focus: false, freshness: 'gaze', phase: 'mill', sunsetMoment: false, music: false };

describe('priority table (design plan §5.4) — every combination', () => {
  const phases: FlockPhase[] = ['mill', 'near', 'departing', 'gone', 'returning'];
  const fresh: Freshness[] = ['gaze', 'watch', 'idle', 'away'];
  for (const paused of [false, true]) for (const focus of [false, true]) for (const f of fresh) for (const phase of phases) for (const sunsetMoment of [false, true]) for (const music of [false, true]) {
    const i = { paused, focus, freshness: f, phase, sunsetMoment, music };
    it(JSON.stringify(i), () => {
      const r = resolve(i);
      if (paused) { expect(r.render).toBe(false); expect(r.fps).toBe(0); return; }
      const settled = focus || f === 'away', airborne = phase === 'mill' || phase === 'near';
      expect(r.paint).toBe(!settled && sunsetMoment && airborne);                 // 日落 × 止/离开/已散 → 不编排鹤
      expect(r.collapseAllowed).toBe(!settled && airborne);                        // 止 defers departure
      expect(r.perchRidge).toBe(settled && airborne);
      expect(r.metricsValid).toBe(!settled && airborne);                           // perched cranes are never read as a transition
      if (music) expect(r.fps).toBe(30);
    });
  }
});

describe('freshness and clocks', () => {
  it('ladder by recency; away only in deep night after 45 min or in power-save', () => {
    expect(freshness(10, 600)).toBe('gaze');
    expect(freshness(300, 600)).toBe('watch');
    expect(freshness(5000, 600)).toBe('idle');                // daytime: never perches for lack of input
    expect(freshness(5000, 150)).toBe('away');
    expect(freshness(10, 600, true)).toBe('away');
  });
  it('night departure needs ≥02:00, night sky, and ≥45 min without input', () => {
    expect(nightDepartureGate(150, 3000, -40)).toBe(true);
    expect(nightDepartureGate(150, 100, -40)).toBe(false);
    expect(nightDepartureGate(60, 3000, -40)).toBe(false);
    expect(nightDepartureGate(1320, 3000, -40)).toBe(false);          // 22:00 is not "after 02:00"
  });
  it('deep-night dimming follows the clock', () => {
    expect(deepNight(30)).toBe(0); expect(deepNight(120)).toBe(1); expect(deepNight(400)).toBe(0);
  });
});

describe('attention budget', () => {
  const t0 = Date.UTC(2026, 8, 29, 2);   // 10:00 CST
  it('≥45 min apart, ≤2 per kind, ≤6 per day, sunset always allowed', () => {
    const b = new AttentionBudget();
    expect(b.allow('firstNote', t0)).toBe(true); b.record('firstNote', t0);
    expect(b.allow('auspice', t0 + 10 * 60e3)).toBe(false);
    expect(b.allow('auspice', t0 + 46 * 60e3)).toBe(true); b.record('auspice', t0 + 46 * 60e3);
    b.record('firstNote', t0 + 100 * 60e3);
    expect(b.allow('firstNote', t0 + 200 * 60e3)).toBe(false);          // per-kind cap 2
    for (let k = 0; k < 6; k++) b.record('sunset', t0 + (300 + k) * 60e3);
    expect(b.allow('returnFull', t0 + 500 * 60e3)).toBe(false);         // daily cap
    expect(b.allow('sunset', t0 + 500 * 60e3)).toBe(true);
  });
  it('lost storage is treated as a new day, never as an error', () => {
    const broken = { getItem: () => '{not json', setItem: () => { throw new Error('quota'); } };
    const b = new AttentionBudget(broken);
    expect(b.allow('firstNote', t0)).toBe(true);
    expect(() => b.record('firstNote', t0)).not.toThrow();
  });
});
