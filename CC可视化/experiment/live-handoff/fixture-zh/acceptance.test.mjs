import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJob, summarizeJobs, USER_SENTINEL } from './jobs.mjs';

test('用户原有中文哨兵保留', () => assert.equal(USER_SENTINEL, '用户原有修改：保留章鱼工位🎮—不覆盖'));
test('归一化返回精确新对象且不修改输入', () => {
  const original = { id: ' 任务甲 ', provider: ' Claude ', status: 'working', durationMs: 0, extra: 9 };
  const before = structuredClone(original), result = normalizeJob(original);
  assert.deepEqual(result, { id: '任务甲', provider: 'claude', status: 'working', durationMs: 0 });
  assert.deepEqual(original, before); assert.notEqual(result, original);
});
test('非法归一化输入被拒绝', () => {
  const base = { id: '甲', provider: 'gpt', status: 'idle', durationMs: 3 };
  for (const input of [null, [], '文字', {}, {...base,id:'　'}, {...base,provider:1}, {...base,status:' Idle'},
    {...base,durationMs:-1}, {...base,durationMs:1.5}, {...base,durationMs:Infinity}, {...base,durationMs:Number.MAX_SAFE_INTEGER+1}]) {
    assert.throws(() => normalizeJob(input), TypeError);
  }
});
test('有效状态与安全整数上界', () => {
  for (const status of ['idle','failed','working']) assert.equal(normalizeJob({id:'甲',provider:'x',status,durationMs:Number.MAX_SAFE_INTEGER}).status,status);
});
test('中文与 emoji 保留且不做兼容性归一化', () => {
  assert.deepEqual(normalizeJob({id:'　Ａ章鱼🐙　',provider:' 咖啡CLAUDE☕ ',status:'idle',durationMs:2}),
    {id:'Ａ章鱼🐙',provider:'咖啡claude☕',status:'idle',durationMs:2});
});
test('聚合全部状态并按普通字符串比较排序', () => {
  const jobs = [
    {id:'甲',provider:' Kimi ',status:'idle',durationMs:10},
    {id:'乙',provider:'CLAUDE',status:'working',durationMs:7},
    {id:'丙',provider:'claude',status:'failed',durationMs:5},
    {id:'丁',provider:'kimi',status:'working',durationMs:0},
  ];
  const before = structuredClone(jobs);
  assert.deepEqual(summarizeJobs(jobs), [
    {provider:'claude',total:2,working:1,idle:0,failed:1,durationMs:12},
    {provider:'kimi',total:2,working:1,idle:1,failed:0,durationMs:10},
  ]); assert.deepEqual(jobs,before);
});
test('空数组与非数组检查', () => {
  assert.deepEqual(summarizeJobs([]),[]);
  assert.throws(()=>summarizeJobs(null),TypeError);
});
test('重复中文 id 与非法成员被拒绝', () => {
  const a={id:'甲',provider:'x',status:'idle',durationMs:0};
  assert.throws(()=>summarizeJobs([a,{...a,id:' 甲 ',provider:'y'}]),TypeError);
  assert.throws(()=>summarizeJobs([a,{}]),TypeError);
});
test('安全整数溢出与原型形状供应商名称', () => {
  const a={id:'甲',provider:'__proto__',status:'idle',durationMs:Number.MAX_SAFE_INTEGER};
  assert.throws(()=>summarizeJobs([a,{...a,id:'乙',durationMs:1}]),RangeError);
  assert.deepEqual(summarizeJobs([{...a,durationMs:0}]),[{provider:'__proto__',total:1,working:0,idle:1,failed:0,durationMs:0}]);
});
test('中文供应商按码元排序且全角 id 不与半角合并', () => {
  const make=(id,provider)=>({id,provider,status:'idle',durationMs:1});
  assert.deepEqual(summarizeJobs([make('Ａ','章鱼'),make('A','咖啡'),make('乙','🎮')]), [
    {provider:'咖啡',total:1,working:0,idle:1,failed:0,durationMs:1},
    {provider:'章鱼',total:1,working:0,idle:1,failed:0,durationMs:1},
    {provider:'🎮',total:1,working:0,idle:1,failed:0,durationMs:1},
  ]);
});
