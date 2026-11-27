/** Gentle, frame-rate-independent pointer motion for an ambient wallpaper. */
export const DEFAULT_SETTINGS = Object.freeze({
  response: 0.20,
  motion: 0.28,
  quality: 'balanced',
  exposure: 1,
  paused: false,
});

const QUALITIES = new Set(['quiet', 'balanced', 'high']);
const MAX_DT = 0.1;
const SMOOTHING_SECONDS = 1.6;
const ENERGY_SMOOTHING_SECONDS = 2.4;
const IDLE_GRACE_SECONDS = 6;
const IDLE_FADE_SECONDS = 8;
const DEAD_ZONE = 0.08;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;

/** Accept only known fields and finite numbers; safe for persisted JSON. */
export function sanitizeSettings(input) {
  const settings = input && typeof input === 'object' && !Array.isArray(input)
    ? input : {};
  return {
    response: clamp(finite(settings.response, DEFAULT_SETTINGS.response), 0, 1),
    motion: clamp(finite(settings.motion, DEFAULT_SETTINGS.motion), 0, 1),
    quality: QUALITIES.has(settings.quality) ? settings.quality : DEFAULT_SETTINGS.quality,
    exposure: clamp(finite(settings.exposure, DEFAULT_SETTINGS.exposure), 0.5, 1.8),
    paused: typeof settings.paused === 'boolean' ? settings.paused : DEFAULT_SETTINGS.paused,
  };
}

function soften(value) {
  const magnitude = Math.abs(value);
  if (magnitude <= DEAD_ZONE) return 0;
  // Smoothstep gives a soft entrance into the useful range, without a jump.
  const t = (magnitude - DEAD_ZONE) / (1 - DEAD_ZONE);
  return Math.sign(value) * t * t * (3 - 2 * t);
}

// Exact low-pass integration when the target itself decays exponentially.
// This avoids tuning the feel to one monitor's frame rate.
function follow(value, targetAtStart, seconds, smoothing, fading) {
  const filterDecay = Math.exp(-seconds / smoothing);
  if (!fading) return targetAtStart + (value - targetAtStart) * filterDecay;
  const targetDecay = Math.exp(-seconds / IDLE_FADE_SECONDS);
  return value * filterDecay
    + targetAtStart * (targetDecay - filterDecay) / (1 - smoothing / IDLE_FADE_SECONDS);
}

/**
 * move(x, y, timeSeconds): normalized coordinates; the timestamp may be
 * performance.now() / 1000. The first timestamp anchors the internal clock.
 * Later timestamps can advance it, but cannot move it backwards.
 * step(dtSeconds): advances that clock by 0..0.1 seconds and returns a fresh
 * { x, y, energy, engagement } snapshot. Hidden-tab gaps cannot jump motion.
 * Idle is measured in this clamped animation time between input events.
 * leave(): softly returns to rest. reset(): immediately rests, retaining response.
 */
export function createDynamics({ response = DEFAULT_SETTINGS.response } = {}) {
  let strength = clamp(finite(response, DEFAULT_SETTINGS.response), 0, 1);
  let pointerX = 0;
  let pointerY = 0;
  let inside = false;
  let clock = 0;
  let anchored = false;
  let lastMove = 0;
  let x = 0;
  let y = 0;
  let energy = 0;
  let engagement = 0;

  function snapshot() {
    return {
      x: clamp(x, -strength, strength),
      y: clamp(y, -strength, strength),
      energy: clamp(energy, 0, strength),
      engagement: clamp(engagement, 0, 1),
    };
  }

  function advance(seconds, idleAtStart) {
    const fading = inside && idleAtStart >= IDLE_GRACE_SECONDS;
    const idleGain = inside && strength > 0
      ? Math.exp(-Math.max(0, idleAtStart - IDLE_GRACE_SECONDS) / IDLE_FADE_SECONDS)
      : 0;
    const targetX = pointerX * strength * idleGain;
    const targetY = pointerY * strength * idleGain;
    // Energy uses position, never raw event velocity, so fast input cannot spike.
    const targetEnergy = Math.hypot(pointerX, pointerY) / Math.SQRT2 * strength * idleGain * 0.6;
    x = follow(x, targetX, seconds, SMOOTHING_SECONDS, fading);
    y = follow(y, targetY, seconds, SMOOTHING_SECONDS, fading);
    energy = follow(energy, targetEnergy, seconds, ENERGY_SMOOTHING_SECONDS, fading);
    engagement = follow(engagement, idleGain, seconds, SMOOTHING_SECONDS, fading);
  }

  return {
    move(nextX, nextY, timeSeconds) {
      pointerX = soften(clamp(finite(nextX, 0), -1, 1));
      pointerY = soften(clamp(finite(nextY, 0), -1, 1));
      if (Number.isFinite(timeSeconds) && timeSeconds >= 0) {
        clock = anchored ? Math.max(clock, timeSeconds) : timeSeconds;
        anchored = true;
      }
      lastMove = clock;
      inside = true;
    },

    leave() {
      inside = false;
    },

    setResponse(value) {
      if (!Number.isFinite(value)) return;
      strength = clamp(value, 0, 1);
      x = clamp(x, -strength, strength);
      y = clamp(y, -strength, strength);
      energy = clamp(energy, 0, strength);
      if (strength === 0) engagement = 0;
    },

    step(dtSeconds) {
      const seconds = clamp(finite(dtSeconds, 0), 0, MAX_DT);
      if (seconds === 0) return snapshot();
      const idleAtStart = Math.max(0, clock - lastMove);
      const toFade = IDLE_GRACE_SECONDS - idleAtStart;
      // Split the exact moment where the held target starts drifting to center.
      if (inside && toFade > 0 && toFade < seconds) {
        advance(toFade, idleAtStart);
        advance(seconds - toFade, IDLE_GRACE_SECONDS);
      } else {
        advance(seconds, idleAtStart);
      }
      clock += seconds;
      return snapshot();
    },

    reset() {
      pointerX = pointerY = x = y = energy = engagement = 0;
      clock = lastMove = 0;
      anchored = false;
      inside = false;
    },
  };
}
