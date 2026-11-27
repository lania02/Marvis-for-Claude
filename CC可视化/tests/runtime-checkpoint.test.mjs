import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { registerWorkspace } from '../server/hub/workspaces.mjs';
import { createCheckpoint, verifyBundle, exportCheckpoint } from '../server/hub/checkpoints.mjs';
import { readContext } from '../server/hub/context.mjs';
import { uuid, canonical, sha256 } from '../server/hub/schema.mjs';
import { launchOwnedProcess } from '../server/runtime/owned-process.mjs';

const windows = { skip:process.platform !== 'win32', timeout:30000 };
const worker = fileURLToPath(new URL('./fixtures/owned-worker.mjs', import.meta.url));
async function fixture(t, { otherDirectory = false, bindingPatch = {} } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-runtime-checkpoint-'));
  const project = path.join(root, '项目'); await fs.mkdir(project);
  let store, owner;
  t.after(async () => {
    if (owner) { if (owner.isOwned()) await owner.stop({confirmStop:true}).catch(()=>{}); await owner.dispose(); }
    await store?.close(); await fs.rm(root, {recursive:true,force:true});
  });
  await initializeProject(project, true); ({store} = await projectStore(project));
  const {workspace} = await registerWorkspace(project, store, true);
  const taskId=uuid(), runId=uuid(), instanceId=uuid();
  await store.transact(uuid(), [
    {type:'task.created',data:{id:taskId,goal:'保留中文交接证据🐙',acceptance:'不把 Job 停止升级为写权限',constraints:'仅测试程序'}},
    {type:'run.bound',data:{id:runId,instanceId,taskId,workspaceId:workspace.id,provider:'node-fixture',mode:'native-unverified'}},
  ]);
  const cwd = otherDirectory ? path.join(root,'other') : project;
  if(otherDirectory) await fs.mkdir(cwd);
  const binding = {workspaceId:workspace.id,runId,instanceId,leaseEpoch:0,...bindingPatch};
  owner = await launchOwnedProcess({executable:process.execPath,args:[worker,'idle',cwd],cwd,binding,confirmLaunch:true});
  return {root,project,store,owner,taskId,runId,workspace,binding};
}

test('checkpoint rejects running receipts and only binds stopped live-owned evidence without granting a writer', windows, async t => {
  const f=await fixture(t), seq=f.store.info().seq;
  await assert.rejects(createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:f.owner.initial}), {code:'NATIVE_RUN_UNCERTAIN'});
  assert.equal(f.store.info().seq,seq);
  const stopped=await f.owner.stop({confirmStop:true});
  const checkpoint=await createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:stopped});
  const {manifest}=await verifyBundle(checkpoint.directory);
  assert.equal(manifest.runtimeEvidence.checkpointId,checkpoint.id);
  assert.equal(manifest.runtimeEvidence.contentFingerprint,manifest.capture.fingerprint);
  assert.deepEqual(manifest.runtimeEvidence.receipt,stopped);
  assert.equal(manifest.processQuiescence,'not_verified');
  assert.equal(manifest.runtimeEvidence.nativeExecutionAllowed,false);
  assert.equal(manifest.runtimeEvidence.authentication,'not-signed');
  assert.equal(manifest.readiness,'review_required');
  assert.equal(f.store.snapshot().runs[f.runId].status,'bound');
  assert.equal(f.store.snapshot().runs[f.runId].stopObservationId,null);
  await assert.rejects(f.store.transact(uuid(),[{type:'writer.acquired',data:{runId:f.runId,expectedEpoch:0}}]),{code:'NATIVE_EXECUTION_UNAVAILABLE'});
});

test('export retains historical evidence but cannot reconstitute a live receipt after owner closure', windows, async t => {
  const f=await fixture(t), stopped=await f.owner.stop({confirmStop:true});
  const checkpoint=await createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:stopped});
  await f.owner.dispose();
  const destination=path.join(f.root,'export');
  await exportCheckpoint(f.project,f.store,checkpoint.id,destination,true);
  const context=await readContext(destination,{confirm:true});
  assert.equal(context.safety.runtimeEvidenceVerification,'integrity-only');
  assert.equal(context.safety.processQuiescence,'not_verified');
  assert.equal(context.safety.liveWorkspaceVerified,false);
  assert.deepEqual(context.manifest.runtimeEvidence.receipt,stopped);
  for(const receipt of [stopped,context.manifest.runtimeEvidence.receipt])
    await assert.rejects(createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:receipt}),{code:'RUNTIME_OWNERSHIP_LOST'});
});

test('copied, wrong-instance, stale-epoch and foreign-directory evidence cannot bind to a checkpoint', windows, async t => {
  const good=await fixture(t), stopped=await good.owner.stop({confirmStop:true});
  await assert.rejects(createCheckpoint(good.project,good.store,good.taskId,{ownedStopReceipt:structuredClone(stopped)}),{code:'RUNTIME_OWNERSHIP_LOST'});
  await good.owner.dispose();
  for(const [options,code] of [
    [{bindingPatch:{instanceId:uuid()}},'RUN_IDENTITY_MISMATCH'],
    [{bindingPatch:{leaseEpoch:1}},'RUN_IDENTITY_MISMATCH'],
    [{otherDirectory:true},'WORKSPACE_IDENTITY_MISMATCH'],
  ]) {
    const f=await fixture(t,options),receipt=await f.owner.stop({confirmStop:true});
    await assert.rejects(createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:receipt}),{code});
    assert.equal(Object.keys(f.store.snapshot().checkpoints).length,0);
    await f.owner.dispose();
  }
});

test('rehashing tampered metadata cannot promote its scope, permissions or mismatched checkpoint binding', windows, async t => {
  const f=await fixture(t), stopped=await f.owner.stop({confirmStop:true});
  const checkpoint=await createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:stopped});
  const {manifest,integrity}=await verifyBundle(checkpoint.directory);
  for(const mutate of [
    m=>{m.processQuiescence='verified';},
    m=>{m.runtimeEvidence.nativeExecutionAllowed=true;},
    m=>{m.runtimeEvidence.receipt.nativeExecutionAllowed=true;},
    m=>{m.runtimeEvidence.receipt.scope='process-tree';},
    m=>{m.runtimeEvidence.receipt.activeProcesses=1;},
    m=>{m.runtimeEvidence.receipt.memberPids=[42];},
    m=>{m.runtimeEvidence.receipt.instanceId=uuid();},
    m=>{m.runtimeEvidence.checkpointId=uuid();},
    m=>{m.runtimeEvidence.contentFingerprint=sha256('different');},
    m=>{m.runtimeEvidence.policyRevision++;},
  ]) {
    const changed=structuredClone(manifest);mutate(changed);const raw=canonical(changed)+'\n';
    await fs.writeFile(path.join(checkpoint.directory,'manifest.json'),raw);
    await fs.writeFile(path.join(checkpoint.directory,'integrity.json'),JSON.stringify({...integrity,manifest:sha256(raw)}));
    await assert.rejects(verifyBundle(checkpoint.directory),{code:'BUNDLE_CORRUPT'});
  }
});

test('a stopped job does not hide concurrent file edits or resolve unknown external operations', windows, async t => {
  const f=await fixture(t), stopped=await f.owner.stop({confirmStop:true});
  // A separate fake writer records an external intent; stopping our fixture cannot settle it.
  const simulated=uuid();
  await f.store.transact(uuid(),[
    {type:'run.bound',data:{id:simulated,instanceId:uuid(),taskId:f.taskId,workspaceId:f.workspace.id,provider:'fake',mode:'simulation'}},
    {type:'writer.acquired',data:{runId:simulated,expectedEpoch:0}},
    {type:'operation.recorded',data:{id:uuid(),runId:simulated,leaseEpoch:1,risk:'external',description:'unknown synthetic deployment'}},
  ]);
  const checkpoint=await createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:stopped,
    afterFirstCapture:()=>fs.writeFile(path.join(f.project,'changed.txt'),'another writer')});
  const {manifest}=await verifyBundle(checkpoint.directory);
  assert.equal(manifest.scanStable,false);assert.equal(manifest.readiness,'incomplete');
  assert.equal(manifest.context.unresolved.length,1);assert.equal(manifest.context.activeLeases.length,1);
  assert.equal(manifest.runtimeEvidence.receipt.outcome,'stopped');assert.equal(manifest.processQuiescence,'not_verified');
});

test('owner closure during capture refuses evidence attachment and does not commit a checkpoint', windows, async t => {
  const f=await fixture(t), stopped=await f.owner.stop({confirmStop:true}), seq=f.store.info().seq;
  await assert.rejects(createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:stopped,afterFirstCapture:()=>f.owner.dispose()}),{code:'RUNTIME_OWNERSHIP_LOST'});
  assert.equal(f.store.info().seq,seq);assert.equal(Object.keys(f.store.snapshot().checkpoints).length,0);
});

test('task revision changes during capture invalidate the observed checkpoint binding', windows, async t => {
  const f=await fixture(t), stopped=await f.owner.stop({confirmStop:true});
  await assert.rejects(createCheckpoint(f.project,f.store,f.taskId,{ownedStopReceipt:stopped,afterFirstCapture:()=>f.store.transact(uuid(),[
    {type:'task.progress',data:{taskId:f.taskId,expectedRevision:1,summary:'scope changed',next:'review again'}},
  ])}),{code:'REVISION_CONFLICT'});
  assert.equal(Object.keys(f.store.snapshot().checkpoints).length,0);
});
