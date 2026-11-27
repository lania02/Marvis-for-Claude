import test from 'node:test';
import assert from 'node:assert/strict';
import { createRandom, createSceneData, QUALITY } from '../src/scene-data.js';

test('scene generation is reproducible and a different seed changes the geometry', () => {
  const first = createSceneData(2048, 73029);
  assert.deepEqual(first, createSceneData(2048, 73029));
  assert.notDeepEqual(first, createSceneData(2048, 73030));
  const random = createRandom(42);
  for (let i = 0; i < 1000; i++) {
    const value = random();
    assert.ok(Number.isFinite(value) && value >= 0 && value < 1);
  }
});

test('every quality preset produces complete finite geometry with valid point sizes', () => {
  for (const [name, config] of Object.entries(QUALITY)) {
    assert.ok(Number.isInteger(config.particles) && config.particles > 0, name);
    assert.ok(config.pixels > 0 && config.dpr > 0 && config.fps > 0, name);
    const data = createSceneData(config.particles);
    assert.ok(data instanceof Float32Array);
    assert.equal(data.length, config.particles * 8);
    let stars = 0;
    let fibres = 0;
    for (let i = 0; i < data.length; i += 8) {
      for (let j = 0; j < 8; j++) assert.ok(Number.isFinite(data[i + j]), `${name} point ${i / 8} field ${j}`);
      assert.ok(data[i + 4] >= 0 && data[i + 4] <= 1);
      assert.ok(data[i + 5] > 0);
      if (data[i + 6] === 1) {
        stars++;
        assert.ok(Math.abs(data[i]) <= 1 && Math.abs(data[i + 1]) <= 1);
      } else {
        fibres++;
        assert.equal(data[i + 6], 0);
        assert.ok(data[i + 1] > 0);
      }
    }
    assert.ok(stars > 0 && fibres > stars, name);
  }
});
