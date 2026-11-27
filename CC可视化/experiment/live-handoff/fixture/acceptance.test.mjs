import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJob, summarizeJobs, USER_SENTINEL } from './jobs.mjs';

test('existing user export preserved', () => assert.equal(USER_SENTINEL, 'original-user-edit-keep-20260920'));
test('normalization produces exact fresh object without mutation', () => {
  const original = { id: ' A ', provider: ' Claude ', status: 'working', durationMs: 0, extra: 9 };
  const before = structuredClone(original), result = normalizeJob(original);
  assert.deepEqual(result, { id: 'A', provider: 'claude', status: 'working', durationMs: 0 });
  assert.deepEqual(original, before); assert.notEqual(result, original);
});
test('invalid normalization inputs rejected', () => {
  const base = { id:'a', provider:'gpt', status:'idle', durationMs:3 };
  for (const input of [null, [], 'text', {}, {...base,id:' '}, {...base,provider:1}, {...base,status:' Idle'},
    {...base,durationMs:-1}, {...base,durationMs:1.5}, {...base,durationMs:Infinity}, {...base,durationMs:Number.MAX_SAFE_INTEGER+1}]) {
    assert.throws(() => normalizeJob(input), TypeError);
  }
});
test('valid states and safe integer upper bound', () => {
  for (const status of ['idle','failed','working']) assert.equal(normalizeJob({id:'a',provider:'x',status,durationMs:Number.MAX_SAFE_INTEGER}).status,status);
});
test('grouping aggregates all statuses and sorts providers without input mutation', () => {
  const jobs = [
    {id:'a',provider:' Kimi ',status:'idle',durationMs:10},
    {id:'b',provider:'CLAUDE',status:'working',durationMs:7},
    {id:'c',provider:'claude',status:'failed',durationMs:5},
    {id:'d',provider:'kimi',status:'working',durationMs:0},
  ];
  const before = structuredClone(jobs);
  assert.deepEqual(summarizeJobs(jobs), [
    {provider:'claude',total:2,working:1,idle:0,failed:1,durationMs:12},
    {provider:'kimi',total:2,working:1,idle:1,failed:0,durationMs:10},
  ]); assert.deepEqual(jobs,before);
});
test('empty array and non-array validation', () => {
  assert.deepEqual(summarizeJobs([]),[]);
  assert.throws(()=>summarizeJobs(null),TypeError);
});
test('duplicate normalized ids and invalid members rejected', () => {
  const a={id:'a',provider:'x',status:'idle',durationMs:0};
  assert.throws(()=>summarizeJobs([a,{...a,id:' a ',provider:'y'}]),TypeError);
  assert.throws(()=>summarizeJobs([a,{}]),TypeError);
});
test('safe integer overflow and prototype-shaped provider keys', () => {
  const a={id:'a',provider:'__proto__',status:'idle',durationMs:Number.MAX_SAFE_INTEGER};
  assert.throws(()=>summarizeJobs([a,{...a,id:'b',durationMs:1}]),RangeError);
  assert.deepEqual(summarizeJobs([{...a,durationMs:0}]),[{provider:'__proto__',total:1,working:0,idle:1,failed:0,durationMs:0}]);
});
