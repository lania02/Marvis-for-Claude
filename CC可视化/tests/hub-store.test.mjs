import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import { openStore as rawOpenStore, readJournal, recoverLock } from '../server/hub/store.mjs';
import { uuid, reduce, initialState, canonical } from '../server/hub/core.mjs';

const fixtures = new Map();
async function openStore(dir, options) {
  const store = await rawOpenStore(dir, options);
  fixtures.get(dir).push(store);
  return store;
}
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-store-test-'));
  fixtures.set(dir, []);
  // Cleanup only the exact mkdtemp-owned fixture, never a user project.
  t.after(async () => {
    for (const store of fixtures.get(dir)) await store.close();
    await fs.rm(dir, { recursive: true, force: true }); fixtures.delete(dir);
  });
  return dir;
}
const projectEvent = () => ({ type: 'project.created', data: { id: uuid(), root: path.resolve('fixture') } });
function taskEvent() { return { type: 'task.created', data: { id: uuid(), goal: 'Implement a feature', acceptance: 'Tests pass', constraints: 'Keep existing edits' } }; }

test('durable transaction replays with opaque provider-native IDs', async t => {
  const dir = await fixture(t), store = await openStore(dir);
  const task = taskEvent();
  await store.transact(uuid(), [projectEvent(), task]);
  await store.transact(uuid(), [{ type: 'run.created', data: { id: uuid(), taskId: task.data.id, provider: 'fake', nativeIds: { thread: 'thr/not/a/uuid' } } }]);
  const expected = store.snapshot(); await store.close();
  const next = await openStore(dir);
  assert.deepEqual(next.snapshot(), expected); assert.equal(next.info().seq, 2); await next.close();
});
test('request idempotency and changed-payload rejection', async t => {
  const store = await openStore(await fixture(t)); t.after(() => store.close());
  const req = uuid(), events = [projectEvent()];
  const receipt = await store.transact(req, events);
  assert.deepEqual(await store.transact(req, events), receipt);
  await assert.rejects(store.transact(req, [projectEvent()]), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.equal(store.info().seq, 1);
});
test('invalid multi-event transaction commits nothing', async t => {
  const store = await openStore(await fixture(t)); t.after(() => store.close());
  await assert.rejects(store.transact(uuid(), [projectEvent(), { type: 'not-supported', data: {} }]), { code: 'INVALID_EVENT' });
  assert.equal(store.info().seq, 0); assert.equal(store.snapshot().project, null);
});
test('canonical JSON rejects sparse arrays and nonfinite values before persistence', () => {
  for (const value of [Array(1), [undefined], NaN, Infinity, { field: undefined }, new Date()]) {
    assert.throws(() => canonical(value), { code: 'INVALID_INPUT' });
  }
});
test('concurrent updates use optimistic revisions without overwrites', async t => {
  const store = await openStore(await fixture(t)); t.after(() => store.close());
  const task = taskEvent(); await store.transact(uuid(), [projectEvent(), task]);
  const update = { type: 'task.progress', data: { taskId: task.data.id, expectedRevision: 1, summary: 'reported only', next: 'verify' } };
  const results = await Promise.allSettled([store.transact(uuid(), [update]), store.transact(uuid(), [update])]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(store.snapshot().tasks[task.data.id].progress[0].evidenceStatus, 'reported');
});
test('partial trailing record is preserved and linked into a new segment', async t => {
  const dir = await fixture(t), store = await openStore(dir);
  await store.transact(uuid(), [projectEvent()]); await store.close();
  const file = path.join(dir, 'events', '000001.jsonl');
  await fs.appendFile(file, '{"partial":'); const original = await fs.readFile(file);
  const next = await openStore(dir); assert.ok(next.info().recoveredTail);
  await next.transact(uuid(), [taskEvent()]); await next.close();
  assert.deepEqual(await fs.readFile(file), original);
  const replay = await readJournal(dir); assert.equal(replay.seq, 2); assert.equal(replay.tail, null);
});
test('empty recovery segment left by a failed open/write can be reused safely',async t=>{
  const dir=await fixture(t),store=await openStore(dir);
  await store.transact(uuid(),[projectEvent()]);await store.close();
  await fs.appendFile(path.join(dir,'events','000001.jsonl'),'{partial');
  await fs.writeFile(path.join(dir,'events','000002.jsonl'),'');
  const next=await openStore(dir);await next.transact(uuid(),[taskEvent()]);await next.close();
  assert.equal((await readJournal(dir)).seq,2);
});
test('abrupt process exit preserves committed facts; explicit dead-lock recovery',async t=>{
  const dir=await fixture(t);
  const moduleUrl=new URL('../server/hub/store.mjs',import.meta.url).href;
  const events=[projectEvent()];
  const code=`const {openStore}=await import(${JSON.stringify(moduleUrl)});const s=await openStore(${JSON.stringify(dir)});await s.transact(${JSON.stringify(uuid())},${JSON.stringify(events)});process.exit(0);`;
  await promisify(execFile)(process.execPath,['--input-type=module','-e',code],{windowsHide:true,timeout:15000});
  const lock=JSON.parse(await fs.readFile(path.join(dir,'lock.json'),'utf8'));
  await recoverLock(dir,lock.nonce);
  const store=await openStore(dir);assert.equal(store.snapshot().project.id,events[0].data.id);await store.close();
});
test('interior corruption is not silently repaired', async t => {
  const dir = await fixture(t), store = await openStore(dir);
  await store.transact(uuid(), [projectEvent()]); await store.close();
  await fs.appendFile(path.join(dir, 'events', '000001.jsonl'), '{broken}\n');
  await assert.rejects(openStore(dir), { code: 'JOURNAL_CORRUPT' });
});
test('failed fsync poisons writer; retry after reopen does not duplicate', async t => {
  const dir = await fixture(t);
  const store = await openStore(dir, { beforeSync: () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } });
  const req = uuid(), events = [projectEvent()];
  await assert.rejects(store.transact(req, events), { code: 'STORAGE_UNAVAILABLE' });
  assert.equal(store.snapshot().project, null);
  await assert.rejects(store.transact(uuid(), [taskEvent()]), { code: 'STORAGE_UNAVAILABLE' });
  await store.close();
  const next = await openStore(dir); await next.transact(req, events); assert.equal(next.info().seq, 1); await next.close();
});
test('second writer refused; live process lock never recovered by force', async t => {
  const dir = await fixture(t), store = await openStore(dir); t.after(() => store.close());
  await assert.rejects(openStore(dir), { code: 'STORE_LOCKED' });
  const lock = JSON.parse(await fs.readFile(path.join(dir,'lock.json'),'utf8'));
  await assert.rejects(recoverLock(dir, lock.nonce), { code: 'LOCK_UNCERTAIN' });
});
test('malformed lock owners never reach process liveness checks', async t => {
  const dir = await fixture(t), nonce = uuid();
  for (const pid of [0, -1, '123', null]) {
    await fs.writeFile(path.join(dir, 'lock.json'), JSON.stringify({ version: 1, host: os.hostname(), nonce, pid }));
    await assert.rejects(recoverLock(dir, nonce), { code: 'LOCK_UNCERTAIN' });
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'lock.json'), 'utf8')).pid, pid);
  }
});
test('workspace lease excludes a different task and requires confirmed release', () => {
  const state = initialState(), p = projectEvent(), a = taskEvent(), b = taskEvent();
  [p,a,b].forEach(e => reduce(state,e));
  const r1 = uuid(), r2 = uuid(), workspace = path.resolve('test');
  for (const [r, task] of [[r1,a],[r2,b]]) reduce(state, { type: 'run.created', data: { id:r, taskId:task.data.id,provider:'fake' } });
  reduce(state, { type:'lease.acquired',data:{runId:r1,workspace} });
  assert.throws(() => reduce(state, {type:'lease.acquired',data:{runId:r2,workspace}}), {code:'WORKSPACE_BUSY'});
  assert.throws(() => reduce(state, {type:'lease.released',data:{runId:r1,workspace,epoch:1,stopConfirmed:false}}), {code:'NATIVE_RUN_UNCERTAIN'});
  reduce(state, {type:'lease.released',data:{runId:r1,workspace,epoch:1,stopConfirmed:true}});
  reduce(state, {type:'lease.acquired',data:{runId:r2,workspace}});
  assert.equal(state.leases[workspace].epoch,2);
});
