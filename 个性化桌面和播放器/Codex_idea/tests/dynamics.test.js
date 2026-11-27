import test from 'node:test';
import assert from 'node:assert/strict';
import { createDynamics, DEFAULT_SETTINGS, sanitizeSettings } from '../src/dynamics.js';

function run(dynamics, seconds, fps = 60) {
  let state = dynamics.step(0);
  for (let frame = 0; frame < Math.round(seconds * fps); frame++) {
    state = dynamics.step(1 / fps);
  }
  return state;
}

function finiteAndBounded(state, response = 0.2) {
  for (const value of Object.values(state)) assert.ok(Number.isFinite(value));
  assert.ok(Math.abs(state.x) <= response);
  assert.ok(Math.abs(state.y) <= response);
  assert.ok(state.energy >= 0 && state.energy <= response);
  assert.ok(state.engagement >= 0 && state.engagement <= 1);
}

test('settings preserve explicit zero values and reject malformed persistence', () => {
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings([]), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings({ response: NaN, motion: Infinity, exposure: '2', quality: 'ultra', paused: 'false' }), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings({ response: 0, motion: -2, exposure: 9, quality: 'quiet', paused: true, unrelated: 'ignored' }), {
    response: 0, motion: 0, exposure: 1.8, quality: 'quiet', paused: true,
  });
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
});

test('default response stays subtle and bounded even with extreme pointer input', () => {
  const dynamics = createDynamics();
  dynamics.move(9999, -9999, 800);
  const first = dynamics.step(1 / 60);
  assert.ok(first.x > 0 && first.x < 0.003);
  for (let frame = 0; frame < 6000; frame++) {
    if (frame % 3 === 0) dynamics.move(frame % 2 ? -1 : 1, frame % 2 ? 1 : -1, 800 + frame / 60);
    finiteAndBounded(dynamics.step(1 / 60));
  }
});

test('soft dead zone keeps small center movements still', () => {
  const dynamics = createDynamics();
  dynamics.move(0.079, -0.079, 1);
  const state = run(dynamics, 4);
  assert.equal(state.x, 0);
  assert.equal(state.y, 0);
  assert.equal(state.energy, 0);
});

test('at least 1.2 seconds are needed to reach most of a new target', () => {
  const dynamics = createDynamics();
  dynamics.move(1, 0, 0);
  const state = run(dynamics, 1.2);
  assert.ok(state.x > 0.09 && state.x < 0.11);
});

test('30, 60, and 144 Hz agree through holding, idle fade, and leaving', () => {
  function sample(fps) {
    const dynamics = createDynamics();
    dynamics.move(0.8, -0.9, 1234);
    const held = run(dynamics, 3, fps);
    const idle = run(dynamics, 17, fps);
    dynamics.leave();
    const left = run(dynamics, 4, fps);
    return [held, idle, left];
  }
  const baseline = sample(60);
  for (const fps of [30, 144]) {
    sample(fps).forEach((state, i) => {
      for (const key of Object.keys(state)) {
        assert.ok(Math.abs(state[key] - baseline[i][key]) < 1e-9, `${fps} Hz ${key}`);
      }
    });
  }
});

test('a stationary pointer slowly fades after six seconds rather than staying extreme', () => {
  const dynamics = createDynamics();
  dynamics.move(1, 1, 5);
  const held = run(dynamics, 6);
  assert.ok(held.x > 0.19);
  const quiet = run(dynamics, 90);
  assert.ok(quiet.x < 0.00001);
  assert.ok(quiet.energy < 0.00001);
  assert.ok(quiet.engagement < 0.0001);
});

test('zero response immediately mutes existing motion and stays muted', () => {
  const dynamics = createDynamics();
  dynamics.move(1, 1, 0);
  run(dynamics, 3);
  dynamics.setResponse(0);
  assert.deepEqual(dynamics.step(0), { x: 0, y: 0, energy: 0, engagement: 0 });
  dynamics.move(-1, 1, 10);
  assert.deepEqual(run(dynamics, 2), { x: 0, y: 0, energy: 0, engagement: 0 });
  dynamics.setResponse(0.1);
  finiteAndBounded(run(dynamics, 2), 0.1);
});

test('leave eases home; reset is immediate and preserves the chosen response', () => {
  const dynamics = createDynamics({ response: 0.1 });
  dynamics.move(1, 1, 0);
  const active = run(dynamics, 3);
  dynamics.leave();
  const next = dynamics.step(1 / 60);
  assert.ok(next.x > 0 && next.x < active.x);
  const quiet = run(dynamics, 30);
  assert.ok(quiet.x < 1e-8 && quiet.energy < 1e-6 && quiet.engagement < 1e-8);
  dynamics.reset();
  assert.deepEqual(dynamics.step(0), { x: 0, y: 0, energy: 0, engagement: 0 });
  dynamics.move(1, 1, 0);
  finiteAndBounded(run(dynamics, 3), 0.1);
});

test('invalid input and a hidden-tab time gap never create nonfinite values or jumps', () => {
  const dynamics = createDynamics({ response: NaN });
  dynamics.move(NaN, Infinity, NaN);
  dynamics.setResponse(Infinity);
  for (const dt of [NaN, Infinity, -1, undefined, '1']) finiteAndBounded(dynamics.step(dt));
  dynamics.move(1, -1, 100);
  const before = dynamics.step(0);
  const after = dynamics.step(3600);
  assert.ok(Math.abs(after.x - before.x) < 0.013);
  finiteAndBounded(after);
  dynamics.move(1, -1, 99); // Stale event timestamps cannot rewind the clock.
  finiteAndBounded(run(dynamics, 10));
  dynamics.setResponse(-1);
  finiteAndBounded(dynamics.step(1 / 60), 0);
});
