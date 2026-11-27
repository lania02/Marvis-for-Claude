import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { uuid } from '../server/hub/schema.mjs';
import { launchOwnedProcess, assertOwnedReceipt, runtimeEnvironment } from '../server/runtime/owned-process.mjs';

const fixtureFile=fileURLToPath(new URL('./fixtures/owned-worker.mjs',import.meta.url));
const binding=()=>({workspaceId:uuid(),runId:uuid(),instanceId:uuid(),leaseEpoch:0});
const windows={skip:process.platform!=='win32',timeout:30000};
async function waitFor(fn,ms=8000) {
  const start=Date.now();while(Date.now()-start<ms){const r=await fn();if(r)return r;await delay(50);}throw new Error('Timed out waiting for controlled fixture');
}
async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-owned-中文-')), owners=[];
  t.after(async()=>{for(const owner of owners){if(owner.isOwned())await owner.stop({confirmStop:true}).catch(()=>{});await owner.dispose();}await fs.rm(root,{recursive:true,force:true});});
  const launch=async(mode,extra=[])=>{const directory=path.join(root,uuid());await fs.mkdir(directory);const b=binding();
    const owner=await launchOwnedProcess({executable:process.execPath,args:[fixtureFile,mode,directory,...extra],cwd:directory,binding:b,confirmLaunch:true});
    owners.push(owner);return {owner,b,directory};};
  return {root,launch};
}
async function exists(file){return fs.stat(file).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;});}

test('owned launch requires explicit consent before any IO and strips credential/config environment',async()=>{
  await assert.rejects(launchOwnedProcess({}),{code:'CONFIRMATION_REQUIRED'});
  const input={SystemRoot:'C:/Windows',PATH:'path',TEMP:'temp',OPENAI_API_KEY:'not-used',NODE_OPTIONS:'--require bad',USERPROFILE:'personal'};
  assert.deepEqual(runtimeEnvironment(input),{SystemRoot:'C:/Windows',PATH:'path',TEMP:'temp'});
  assert.equal(input.NODE_OPTIONS,'--require bad');
  assert.throws(()=>assertOwnedReceipt({outcome:'stopped'},binding()),{code:'RUNTIME_OWNERSHIP_LOST'});
});

test('OS-owned identity is stable; stop requires consent and observes an empty job',windows,async t=>{
  const f=await fixture(t),{owner,b,directory}=await f.launch('idle');
  await waitFor(()=>exists(path.join(directory,'idle.heartbeat')));
  // Windows may include its console host. Assert the owned fixture, not a guessed process count.
  const before=await owner.observe();assert.ok(before.activeProcesses>=1);assert.ok(before.memberPids.includes(before.rootPid));assert.equal(before.outcome,'running');
  assert.equal(before.rootPid,JSON.parse(await fs.readFile(path.join(directory,'idle.json'),'utf8')).pid);
  assert.match(before.creationTimeFileTime,/^\d+$/);assert.equal(before.nativeExecutionAllowed,false);
  assert.throws(()=>owner.stop(),{code:'CONFIRMATION_REQUIRED'});
  const after=await owner.stop({confirmStop:true});assert.equal(after.outcome,'stopped');assert.equal(after.activeProcesses,0);
  assert.deepEqual(after.memberPids,[]);
  assert.equal(after.rootPid,before.rootPid);assert.equal(after.creationTimeFileTime,before.creationTimeFileTime);
  assertOwnedReceipt(after,b);
  assert.throws(()=>assertOwnedReceipt(JSON.parse(JSON.stringify(after)),b),{code:'RUNTIME_OWNERSHIP_LOST'});
  assert.throws(()=>assertOwnedReceipt(after,{...b,instanceId:uuid()}),{code:'RUNTIME_OWNERSHIP_LOST'});
});

test('root exit does not certify child/grandchild stop, including detached children',windows,async t=>{
  const f=await fixture(t),{owner,b,directory}=await f.launch('orphan');
  await waitFor(()=>exists(path.join(directory,'grandchild.heartbeat')));
  const live=await waitFor(async()=>{const r=await owner.observe();return r.rootExited?r:false;});
  assert.ok(live.activeProcesses>=2);assert.ok(live.totalProcesses>=3);assert.equal(live.outcome,'running');
  for(const mode of ['child','grandchild'])assert.ok(live.memberPids.includes(JSON.parse(await fs.readFile(path.join(directory,`${mode}.json`),'utf8')).pid));
  assert.throws(()=>assertOwnedReceipt(live,b),{code:'NATIVE_RUN_UNCERTAIN'});
  const stopped=await owner.stop({confirmStop:true});assert.equal(stopped.activeProcesses,0);assertOwnedReceipt(stopped,b);
  const file=path.join(directory,'grandchild.heartbeat'),last=await fs.readFile(file,'utf8');await delay(150);assert.equal(await fs.readFile(file,'utf8'),last);
});

test('stopping one owned job leaves another independently owned job alive',windows,async t=>{
  const f=await fixture(t),a=await f.launch('idle'),b=await f.launch('idle');
  await waitFor(()=>exists(path.join(b.directory,'idle.heartbeat')));
  await a.owner.stop({confirmStop:true});const other=await b.owner.observe();assert.ok(other.memberPids.includes(other.rootPid));assert.equal(other.rootExited,false);
  const file=path.join(b.directory,'idle.heartbeat'),last=await fs.readFile(file,'utf8');await waitFor(async()=>await fs.readFile(file,'utf8')!==last);
  assert.notEqual(a.owner.launchId,b.owner.launchId);assert.notEqual(a.owner.initial.rootPid,other.rootPid);
});

test('supervisor handle loss invalidates receipts and does not pretend to verify cleanup',windows,async t=>{
  const f=await fixture(t),{owner,b,directory}=await f.launch('orphan');
  await waitFor(()=>exists(path.join(directory,'grandchild.heartbeat')));
  const earlier=await owner.observe();const closed=await owner.dispose();assert.equal(closed.outcome,'unknown');
  assert.throws(()=>assertOwnedReceipt(earlier,b),{code:'RUNTIME_OWNERSHIP_LOST'});
  await assert.rejects(owner.observe(),{code:'RUNTIME_OWNERSHIP_LOST'});
  // A stable heartbeat is supporting cleanup evidence only, NOT a stopped receipt after handle loss.
  await delay(150);const file=path.join(directory,'grandchild.heartbeat'),last=await fs.readFile(file,'utf8');await delay(150);assert.equal(await fs.readFile(file,'utf8'),last);
});

test('literal Windows quoting preserves Chinese, spaces, empty strings, quotes and trailing slashes',windows,async t=>{
  const f=await fixture(t),args=['','中文 章鱼🐙','a"b','ends\\','two\\\\"quotes','& not a shell; $name'];
  const {owner,directory}=await f.launch('arguments',args);
  const result=await waitFor(async()=>{const r=await owner.observe();return r.outcome==='stopped'?r:false;});
  assert.equal(result.rootExitCode,0);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(directory,'arguments.json'),'utf8')).extra,args);
});

test('abrupt controller exit closes non-inherited pipes and bounded descendant heartbeats stop',windows,async t=>{
  const f=await fixture(t),script=fileURLToPath(new URL('./fixtures/owned-controller-crash.mjs',import.meta.url));
  await assert.rejects(promisify(execFile)(process.execPath,[script,f.root],{windowsHide:true,timeout:15000}),e=>e.code===77);
  const lastObservation=JSON.parse(await fs.readFile(path.join(f.root,'controller-last-observation.json'),'utf8'));
  assert.equal(lastObservation.outcome,'running');
  assert.throws(()=>assertOwnedReceipt(lastObservation,binding()),{code:'RUNTIME_OWNERSHIP_LOST'});
  await delay(300);
  // Supporting cleanup evidence only; loss of the owning controller cannot mint a stopped receipt.
  for(const mode of ['child','grandchild']) {
    const file=path.join(f.root,`${mode}.heartbeat`),last=await fs.readFile(file,'utf8');await delay(250);
    assert.equal(await fs.readFile(file,'utf8'),last);
  }
});
