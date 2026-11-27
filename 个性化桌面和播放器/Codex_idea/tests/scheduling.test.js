import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Exercise the actual browser scheduler without requiring a DOM or a GPU.
// Keep the scheduling algorithm in app.js; this fixture only supplies its host.
const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function functionSource(name) {
  const start = appSource.search(new RegExp(`^function ${name}\\(`, 'm'));
  assert.ok(start >= 0, `app.js must expose the ${name} function for this regression fixture`);
  const rest = appSource.slice(start);
  const next = rest.slice(1).search(/^function /m);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
const schedulerSource = ['running', 'stop', 'tick'].map(functionSource).join('\n');

function harness(fps) {
  const draws = [];
  const reports = [];
  const steps = [];
  const context = {
    now: 0, frameHandle: 0, lastFrame: 0, nextDrawAt: 0,
    time: 12, frameCount: 0, fpsWindowFrames: 0, fpsAt: 0, measuredFPS: 0,
    state: {}, settings: { paused: false, motion: 0.28, exposure: 1 },
    document: { hidden: false }, reducedMotion: { matches: false },
    hostPaused: false, contextLost: false,
    dynamics: { step: dt => { steps.push(dt); return {}; } },
    renderer: { config: { fps }, draw: () => draws.push(context.now) },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    diagnostics: () => reports.push({ frames: context.frameCount, fps: context.measuredFPS }),
  };
  vm.createContext(context);
  vm.runInContext(schedulerSource, context, { filename: 'app-scheduler.fixture.js' });
  const tick = now => { context.now = now; context.tick(now); };
  return { context, draws, reports, steps, tick };
}

test('real scheduler preserves 24/30/40 FPS cadence across 60 and 144 Hz displays', () => {
  for (const displayHz of [60, 144]) {
    for (const target of [24, 30, 40]) {
      const fixture = harness(target);
      for (let frame = 0; frame < displayHz * 10; frame++) {
        fixture.tick(1000 + frame * 1000 / displayHz);
      }
      const { draws } = fixture;
      const observed = (draws.length - 1) * 1000 / (draws.at(-1) - draws[0]);
      assert.ok(Math.abs(observed - target) < 0.2, `${displayHz} Hz display: target ${target}, observed ${observed}`);
      assert.equal(fixture.context.frameCount, draws.length);
    }
  }
});

test('periodic diagnostics retain increasing cumulative frame counts', () => {
  const fixture = harness(30);
  for (let frame = 0; frame < 300; frame++) fixture.tick(1000 + frame * 1000 / 60);
  assert.ok(fixture.reports.length >= 4);
  let previous = 0;
  for (const report of fixture.reports) {
    assert.ok(report.frames > previous, `diagnostic frame count ${report.frames} must exceed ${previous}`);
    previous = report.frames;
  }
  // The first partial measurement includes the initial frame; use later windows.
  for (const report of fixture.reports.slice(1)) assert.ok(Math.abs(report.fps - 30) < 1);
});

test('pauses stop rendering and a long gap cannot advance the simulation abruptly', () => {
  const fixture = harness(30);
  fixture.tick(1000);
  fixture.tick(1040);
  fixture.tick(1000000);
  assert.ok(fixture.steps.at(-1) <= 0.1);

  const gates = [
    [fixture.context.settings, 'paused'],
    [fixture.context.document, 'hidden'],
    [fixture.context.reducedMotion, 'matches'],
    [fixture.context, 'hostPaused'],
    [fixture.context, 'contextLost'],
  ];
  for (const [object, key] of gates) {
    object[key] = true;
    const count = fixture.draws.length;
    fixture.tick(2000000);
    assert.equal(fixture.draws.length, count, `${key} must prevent drawing`);
    assert.equal(fixture.context.frameHandle, 0, `${key} must not schedule another frame`);
    object[key] = false;
  }
  const countBeforeStop = fixture.context.frameCount;
  fixture.context.stop();
  fixture.tick(3000000);
  assert.equal(fixture.steps.at(-1), 0);
  assert.equal(fixture.context.frameCount, countBeforeStop + 1);
});
