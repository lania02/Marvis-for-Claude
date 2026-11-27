import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openStore, readJournal, recoverLock } from '../server/hub/store.mjs';
import { uuid, sha256 } from '../server/hub/core.mjs';
import { registerWorkspace, observeWorkspace } from '../server/hub/workspaces.mjs';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { assertSimulationWriter, assertSimulationApproval, handoffStatus, HANDOFF_STAGES } from '../server/hub/control-state.mjs';
import { contextFor } from '../server/hub/checkpoints.mjs';
import { createSimulatedPair, fakeStopEvent, fakeAdvanceEvent } from '../server/providers/fake.mjs';
import { main } from '../hub.mjs';

async function temporary(t, beforeRemove = async () => {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-control-'));
  t.after(async () => { await beforeRemove(); await fs.rm(root, { recursive: true, force: true }); }); return root;
}
async function fixture(t) {
  const stores = [];
  const root = await temporary(t, async () => { for (const s of stores) await s.close(); }), directory = path.join(root, 'journal');
  const store = await openStore(directory); stores.push(store);
  await store.transact(uuid(), [{ type: 'project.created', data: { id: uuid(), root } }]);
  const w = await registerWorkspace(root, store, true);
  const pair = await createSimulatedPair(store, w.workspace.id);
  const hId = uuid(); let tick = 0;
  const at = () => new Date(Date.UTC(2030, 0, 1) + ++tick * 1000).toISOString();
  const send = e => store.transact(uuid(), [e]);
  const request = () => send({ type: 'handoff.requested', at: at(), data: { id: hId, ...pair, taskRevision: 1, sourceEpoch: 1 } });
  const stop = (runId = pair.sourceRunId, changes = {}) => send(fakeStopEvent(store.snapshot(), runId, at(), changes));
  const advance = (changes = {}) => {
    const e = fakeAdvanceEvent(store.snapshot(), hId, at()); Object.assign(e.data, changes); return send(e);
  };
  const reach = async stage => {
    if (!store.snapshot().handoffs[hId]) await request();
    while (store.snapshot().handoffs[hId].stage !== stage) {
      if (store.snapshot().handoffs[hId].stage === 'draining') await stop();
      await advance();
    }
  };
  return { root, directory, store, stores, ...pair, hId, at, send, request, stop, advance, reach };
}
async function rejectedWithoutChange(f, e, code) {
  const state = f.store.snapshot(), seq = f.store.info().seq;
  await assert.rejects(f.send(e), { code }); assert.deepEqual(f.store.snapshot(), state); assert.equal(f.store.info().seq, seq);
}

test('workspace CLI previews, registers once, resolves aliases and exposes no native activation', async t => {
  const root = await temporary(t), project = path.join(root, '项目'); await fs.mkdir(project);
  await initializeProject(project, true);
  const preview = await main(['workspace','--project',project]); assert.equal(preview.applied, false);
  const before = await main(['status','--project',project]); assert.equal(Object.keys(before.state.workspaces).length, 0);
  const bound = await main(['workspace','--project',project,'--apply']); assert.equal(bound.applied, true);
  const alias = path.join(root, 'alias'); await fs.symlink(project, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const again = await main(['workspace','--project',alias,'--apply']);
  assert.equal(again.alreadyRegistered, true); assert.equal(again.workspace.id, bound.workspace.id);
  assert.equal(again.nativeExecutionAllowed, false);
  assert.deepEqual(await main(['handoffs','--project',project]), { nativeExecutionAllowed: false, handoffs: [] });
  await assert.rejects(main(['handoffs','--project',project,'--apply']), { code: 'INVALID_ARGUMENT' });
});

test('copied Hub at the same path but a different directory identity fails closed', async t => {
  const root = await temporary(t), project = path.join(root, 'project'), preserved = path.join(root, 'preserved');
  await fs.mkdir(project); await initializeProject(project, true);
  await main(['workspace','--project',project,'--apply']);
  // Both rename targets are exact children of this mkdtemp-owned fixture, never a user project.
  assert.equal(path.dirname(project), root); assert.equal(path.dirname(preserved), root);
  await fs.rename(project, preserved); await fs.mkdir(project);
  await fs.cp(path.join(preserved, '.agent-hub'), path.join(project, '.agent-hub'), { recursive: true });
  await assert.rejects(projectStore(project), { code: 'WORKSPACE_IDENTITY_MISMATCH' });
  await assert.rejects(fs.stat(path.join(project, '.agent-hub/local/lock.json')), { code: 'ENOENT' });
});

test('registered journal replays; legacy path aliases and boolean release cannot bypass it', async t => {
  const f = await fixture(t);
  for (const e of [
    { type: 'lease.acquired', data: { runId: f.targetRunId, workspace: f.root.toUpperCase() } },
    { type: 'lease.released', data: { runId: f.sourceRunId, workspace: f.workspaceId, epoch: 1, stopConfirmed: true } },
  ]) await rejectedWithoutChange(f, e, 'WORKSPACE_MANAGED');
  const observed = await observeWorkspace(f.root);
  await rejectedWithoutChange(f, { type:'workspace.registered', data:{id:uuid(),projectId:f.store.snapshot().project.id,...observed} }, 'WORKSPACE_EXISTS');
  assert.deepEqual((await readJournal(f.directory)).state, f.store.snapshot());
});

test('native-unverified runs and forged real stop evidence cannot acquire synthetic authority', async t => {
  const f = await fixture(t), rId = uuid(), instanceId = uuid();
  await f.send({ type:'run.bound',data:{id:rId,instanceId,taskId:f.taskId,workspaceId:f.workspaceId,provider:'codex',mode:'native-unverified'} });
  await rejectedWithoutChange(f, {type:'writer.acquired',data:{runId:rId,expectedEpoch:1}}, 'NATIVE_EXECUTION_UNAVAILABLE');
  await rejectedWithoutChange(f, fakeStopEvent(f.store.snapshot(), rId, f.at()), 'NATIVE_EXECUTION_UNAVAILABLE');
  await rejectedWithoutChange(f, fakeStopEvent(f.store.snapshot(), f.sourceRunId, f.at(), {evidenceClass:'os-verified'}), 'INVALID_INPUT');
});

test('request freezes dispatch; duplicate targets, skipped stages and stale revisions are rejected', async t => {
  const f = await fixture(t); await f.request();
  assert.throws(() => assertSimulationWriter(f.store.snapshot(), f.sourceRunId, 1), { code:'DISPATCH_FROZEN' });
  await rejectedWithoutChange(f, {type:'operation.recorded',data:{id:uuid(),runId:f.sourceRunId,leaseEpoch:1,risk:'external',description:'must not dispatch'}}, 'DISPATCH_FROZEN');
  await assert.rejects(f.request(), {code:'HANDOFF_CONFLICT'});
  await assert.rejects(f.advance({to:'active'}), {code:'HANDOFF_PHASE'});
  await assert.rejects(f.advance({expectedRevision:0}), {code:'REVISION_CONFLICT'});
  assert.equal(f.store.snapshot().leases[f.workspaceId].runId, f.sourceRunId);
});

test('stop requires latest matching instance, epoch and full synthetic process tree', async t => {
  const f = await fixture(t); await f.reach('draining');
  await assert.rejects(f.stop(f.sourceRunId,{instanceId:uuid()}), {code:'RUN_IDENTITY_MISMATCH'});
  await assert.rejects(f.stop(f.sourceRunId,{leaseEpoch:0}), {code:'RUN_IDENTITY_MISMATCH'});
  for (const changes of [{outcome:'unknown'},{outcome:'running'},{scope:'direct-child'},{evidenceClass:'reported'}]) {
    await f.stop(f.sourceRunId,changes);
    await assert.rejects(f.advance(), {code:'NATIVE_RUN_UNCERTAIN'});
  }
  await f.stop(); await f.advance(); assert.equal(f.store.snapshot().handoffs[f.hId].stage,'snapshotting');
  const late = fakeStopEvent(f.store.snapshot(),f.sourceRunId,'2000-01-01T00:00:00Z');
  await rejectedWithoutChange(f,late,'STALE_OBSERVATION');
});

test('all nine stages replay durably; activation atomically fences the previous epoch', async t => {
  const f = await fixture(t); await f.request();
  for (const stage of HANDOFF_STAGES) {
    await f.reach(stage);
    const s=f.store.snapshot(); assert.deepEqual((await readJournal(f.directory)).state,s);
    assert.equal(s.handoffs[f.hId].stage,stage);
    assert.equal(s.leases[f.workspaceId].runId,stage==='active'?f.targetRunId:f.sourceRunId);
    assert.equal(s.leases[f.workspaceId].epoch,stage==='active'?2:1);
  }
  assert.throws(() => assertSimulationWriter(f.store.snapshot(),f.sourceRunId,1),{code:'LEASE_CONFLICT'});
  assert.equal(assertSimulationWriter(f.store.snapshot(),f.targetRunId,2).nativeExecutionAllowed,false);
  assert.equal(f.store.snapshot().tasks[f.taskId].status,'ready'); // handoff active is not task completion
});

test('pending approvals and unknown side effects survive handoff and block activation', async t => {
  for (const kind of ['approval','intent','unknown']) {
    const f=await fixture(t), blockedId=uuid();
    if(kind==='approval') await f.send({type:'approval.requested',data:{id:blockedId,runId:f.sourceRunId,leaseEpoch:1,scope:'synthetic deploy',actionHash:sha256('deploy')}});
    else {
      await f.send({type:'operation.recorded',data:{id:blockedId,runId:f.sourceRunId,leaseEpoch:1,risk:'external',description:'unknown synthetic result'}});
      if(kind==='unknown') await f.send({type:'operation.result',data:{id:blockedId,status:'unknown'}});
    }
    await f.reach('ready_to_activate'); const before=f.store.snapshot();
    await assert.rejects(f.advance(),{code:'HANDOFF_BLOCKED'}); assert.deepEqual(f.store.snapshot(),before);
    const status=handoffStatus(before,f.hId,f.at()); assert.equal(status.nativeExecutionAllowed,false);
    assert.ok([...status.pendingApprovals,...status.unresolvedOperations].includes(blockedId));
    const context=contextFor(before,f.taskId); assert.equal(context.handoffs[0].stage,'ready_to_activate');
    assert.equal(context.workspaces[0].id,f.workspaceId);
  }
});

test('ack must preserve exact unresolved IDs and cannot hide missing capabilities', async t => {
  const f=await fixture(t), opId=uuid();
  await f.send({type:'operation.recorded',data:{id:opId,runId:f.sourceRunId,leaseEpoch:1,risk:'write',description:'unknown file edit'}});
  await f.reach('verifying');
  for(const patch of [{unknownOperationIds:[]},{unknownOperationIds:[opId,opId]},{missingCapabilities:['readonly']},{contradictions:['different goal']}]) {
    await assert.rejects(f.advance(patch),{code:'ACK_MISMATCH'});
  }
  await f.advance(); assert.deepEqual(f.store.snapshot().handoffs[f.hId].ack.unknownOperationIds,[opId]);
});

test('share approval binds exact target, manifest, task and policy and must not expire', async t => {
  const f=await fixture(t); await f.reach('review_required');
  for(const patch of [{targetRunId:uuid()},{checkpointId:uuid()},{manifestHash:sha256('changed')},{taskRevision:2},{policyRevision:2},{confirmShare:false}])
    await assert.rejects(f.advance(patch),{code:'APPROVAL_SCOPE_MISMATCH'});
  await assert.rejects(f.advance({expiresAt:'2000-01-01T00:00:00Z'}),{code:'APPROVAL_EXPIRED'});
  await f.reach('ready_to_activate');
  const e=fakeAdvanceEvent(f.store.snapshot(),f.hId,'2030-01-02T00:00:00Z');
  await rejectedWithoutChange(f,e,'APPROVAL_EXPIRED');
});

test('task/policy changes, target-mode errors and workspace changes fail closed', async t => {
  for(const changed of ['task','policy','contents','identity','target']) {
    const f=await fixture(t); await f.reach('ready_to_activate');
    if(changed==='task')await f.send({type:'task.progress',data:{taskId:f.taskId,expectedRevision:1,summary:'scope changed',next:'review again'}});
    if(changed==='policy')await f.send({type:'workspace.policy-changed',data:{workspaceId:f.workspaceId,expectedRevision:1,reason:'permissions changed'}});
    const patch=changed==='contents'?{contentFingerprint:sha256('changed')}:changed==='identity'?{workspaceFingerprint:sha256('different directory')}:changed==='target'?{instanceId:uuid()}:{};
    await assert.rejects(f.advance(patch),{code:changed==='task'?'REVISION_CONFLICT':changed==='policy'?'POLICY_CHANGED':'ACTIVATION_UNVERIFIED'});
  }
});

test('read-only bootstrap capability and actual mode need separate receipts', async t => {
  const f=await fixture(t); await f.reach('preflighting');
  await assert.rejects(f.advance({readOnlyCapable:false}),{code:'CAPABILITY_UNVERIFIED'});
  await f.advance();
  for(const patch of [{observedMode:'workspace-write'},{instanceId:uuid()},{evidenceClass:'reported'}])
    await assert.rejects(f.advance(patch),{code:'TARGET_MODE_UNVERIFIED'});
  await f.advance(); assert.equal(f.store.snapshot().runs[f.targetRunId].status,'synthetic_readonly');
});

test('new negative source observation or stopped target invalidates activation', async t => {
  for(const target of [false,true]) {
    const f=await fixture(t); await f.reach('ready_to_activate');
    await f.stop(target?f.targetRunId:f.sourceRunId,target?{}:{outcome:'unknown'});
    await assert.rejects(f.advance(),{code:target?'ACTIVATION_UNVERIFIED':'NATIVE_RUN_UNCERTAIN'});
  }
});

test('approved actions cannot be inherited by a different action or run', async t => {
  const f=await fixture(t), aId=uuid(), hash=sha256('one action');
  await f.send({type:'approval.requested',data:{id:aId,runId:f.sourceRunId,leaseEpoch:1,actionHash:hash,scope:'one file'}});
  await f.send({type:'approval.resolved',data:{id:aId,expectedRevision:1,actionHash:hash,decision:'approved'}});
  assert.equal(assertSimulationApproval(f.store.snapshot(),aId,f.sourceRunId,1,hash,'one file').nativeExecutionAllowed,false);
  assert.throws(()=>assertSimulationApproval(f.store.snapshot(),aId,f.sourceRunId,1,sha256('other'),'one file'),{code:'APPROVAL_SCOPE_MISMATCH'});
  await f.reach('active');
  assert.throws(()=>assertSimulationApproval(f.store.snapshot(),aId,f.targetRunId,2,hash,'one file'),{code:'APPROVAL_SCOPE_MISMATCH'});
});

test('late uncertainty about a prior writer freezes the already activated successor', async t => {
  const f=await fixture(t); await f.reach('active');
  await f.stop(f.sourceRunId,{outcome:'running'});
  assert.throws(()=>assertSimulationWriter(f.store.snapshot(),f.targetRunId,2),{code:'NATIVE_RUN_UNCERTAIN'});
  await rejectedWithoutChange(f,{type:'operation.recorded',data:{id:uuid(),runId:f.targetRunId,leaseEpoch:2,risk:'write',description:'must freeze'}},'NATIVE_RUN_UNCERTAIN');
});

test('writer dispatch freezes when its task or policy revision changes', async t => {
  for(const policy of [false,true]) {
    const f=await fixture(t);
    await f.send(policy?{type:'workspace.policy-changed',data:{workspaceId:f.workspaceId,expectedRevision:1,reason:'revoke old scope'}}:
      {type:'task.progress',data:{taskId:f.taskId,expectedRevision:1,summary:'revised task',next:'review scope'}});
    assert.throws(()=>assertSimulationWriter(f.store.snapshot(),f.sourceRunId,1),{code:'WRITER_SCOPE_CHANGED'});
  }
});

test('new workspace registration cannot discard live legacy leases or unresolved legacy operations', async t => {
  for(const kind of ['lease','operation']) {
    const root=await temporary(t);await initializeProject(root,true);
    const {store}=await projectStore(root);
    try {
      const taskId=uuid(),runId=uuid();
      await store.transact(uuid(),[
        {type:'task.created',data:{id:taskId,goal:'legacy',acceptance:'preserve',constraints:''}},
        {type:'run.created',data:{id:runId,taskId,provider:'fake'}},
        kind==='lease'?{type:'lease.acquired',data:{runId,workspace:root}}:
          {type:'operation.recorded',data:{id:uuid(),runId,risk:'external',description:'legacy unknown'}},
      ]);
      const before=store.snapshot();await assert.rejects(registerWorkspace(root,store,true),{code:'WORKSPACE_BUSY'});
      assert.deepEqual(store.snapshot(),before);
    } finally {await store.close();}
  }
});

test('another task cannot acquire the same workspace writer; unbound operations cannot bypass it', async t => {
  const f=await fixture(t),taskId=uuid(),runId=uuid(),legacyId=uuid();
  await f.store.transact(uuid(),[
    {type:'task.created',data:{id:taskId,goal:'second task',acceptance:'exclusive writer',constraints:''}},
    {type:'run.bound',data:{id:runId,taskId,workspaceId:f.workspaceId,instanceId:uuid(),provider:'fake',mode:'simulation'}},
    {type:'run.created',data:{id:legacyId,taskId,provider:'fake'}},
  ]);
  await rejectedWithoutChange(f,{type:'writer.acquired',data:{runId,expectedEpoch:1}},'WORKSPACE_BUSY');
  await rejectedWithoutChange(f,{type:'operation.recorded',data:{id:uuid(),runId:legacyId,risk:'write',description:'bypass'}},'WORKSPACE_MANAGED');
});

test('frozen approval cannot be granted but exact denial/cancellation unblocks review without inheritance', async t => {
  const f=await fixture(t),approvalId=uuid(),actionHash=sha256('scoped action');
  await f.send({type:'approval.requested',data:{id:approvalId,runId:f.sourceRunId,leaseEpoch:1,scope:'one file',actionHash}});
  await f.reach('ready_to_activate');
  await rejectedWithoutChange(f,{type:'approval.resolved',data:{id:approvalId,expectedRevision:1,actionHash,decision:'approved'}},'APPROVAL_SCOPE_MISMATCH');
  await f.send({type:'approval.resolved',data:{id:approvalId,expectedRevision:1,actionHash,decision:'cancelled'}});
  await f.advance();assert.equal(f.store.snapshot().approvals[approvalId].status,'cancelled');
});

test('cancel before bootstrap never starts the target or restores the source writer', async t => {
  const f=await fixture(t);await f.reach('requested');
  let h=f.store.snapshot().handoffs[f.hId];
  await f.send({type:'handoff.cancelled',at:f.at(),data:{id:f.hId,expectedRevision:h.revision,reason:'cancel before spawn'}});
  h=f.store.snapshot().handoffs[f.hId];
  await assert.rejects(f.send({type:'handoff.closed',data:{id:f.hId,expectedRevision:h.revision}}),{code:'NATIVE_RUN_UNCERTAIN'});
  await f.stop();await f.send({type:'handoff.closed',data:{id:f.hId,expectedRevision:h.revision}});
  const state=f.store.snapshot();assert.equal(state.runs[f.targetRunId].status,'bound');
  assert.equal(state.leases[f.workspaceId].active,false);
  assert.throws(()=>assertSimulationWriter(state,f.sourceRunId,1),{code:'LEASE_CONFLICT'});
});

test('failure/cancellation retain reservation until all potentially started runtimes are stopped', async t => {
  const f=await fixture(t); await f.reach('bootstrapping');
  let h=f.store.snapshot().handoffs[f.hId];
  await f.send({type:'handoff.failed',at:f.at(),data:{id:f.hId,expectedRevision:h.revision,reason:'target startup outcome unknown'}});
  h=f.store.snapshot().handoffs[f.hId];
  await f.send({type:'handoff.cancelled',at:f.at(),data:{id:f.hId,expectedRevision:h.revision,reason:'operator cancelled'}});
  h=f.store.snapshot().handoffs[f.hId];
  await assert.rejects(f.send({type:'handoff.closed',data:{id:f.hId,expectedRevision:h.revision}}),{code:'NATIVE_RUN_UNCERTAIN'});
  await assert.rejects(f.advance(),{code:'HANDOFF_PHASE'});
  assert.equal(f.store.snapshot().workspaces[f.workspaceId].handoffId,f.hId);
  await f.stop(f.targetRunId);
  await f.send({type:'handoff.closed',data:{id:f.hId,expectedRevision:h.revision}});
  assert.equal(f.store.snapshot().leases[f.workspaceId].active,false);
  assert.equal(f.store.snapshot().workspaces[f.workspaceId].handoffId,null);
  assert.equal(f.store.snapshot().runs[f.sourceRunId].status,'synthetic_stopped');
});

test('same activation request is idempotent; a second distinct request cannot advance or duplicate target', async t => {
  const f=await fixture(t); await f.reach('ready_to_activate');
  const requestId=uuid(),event=fakeAdvanceEvent(f.store.snapshot(),f.hId,f.at());
  const receipt=await f.store.transact(requestId,[event]);
  assert.deepEqual(await f.store.transact(requestId,[event]),receipt);
  await assert.rejects(f.send(event),{code:'REVISION_CONFLICT'});
  assert.equal(Object.keys(f.store.snapshot().runs).length,2); assert.equal(f.store.snapshot().leases[f.workspaceId].epoch,2);
});

test('process exit at bootstrap recovers the reservation, not a restarted target', async t => {
  const f=await fixture(t); await f.reach('preflighting');
  const event=fakeAdvanceEvent(f.store.snapshot(),f.hId,f.at()); await f.store.close();
  const moduleUrl=new URL('../server/hub/store.mjs',import.meta.url).href;
  const code=`const {openStore}=await import(${JSON.stringify(moduleUrl)});const store=await openStore(${JSON.stringify(f.directory)});await store.transact(${JSON.stringify(uuid())},${JSON.stringify([event])});process.exit(0);`;
  await promisify(execFile)(process.execPath,['--input-type=module','-e',code],{windowsHide:true,timeout:15000});
  const lock=JSON.parse(await fs.readFile(path.join(f.directory,'lock.json'),'utf8'));
  await recoverLock(f.directory,lock.nonce);
  const recovered=await openStore(f.directory);f.stores.push(recovered);
  const s=recovered.snapshot();assert.equal(s.handoffs[f.hId].stage,'bootstrapping');
  assert.equal(s.workspaces[f.workspaceId].handoffId,f.hId);assert.equal(Object.keys(s.runs).length,2);
  assert.throws(()=>assertSimulationWriter(s,f.targetRunId,2),{code:'LEASE_CONFLICT'});
});
