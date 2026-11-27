// Only a newly-created, bounded Node fixture is launched. No arbitrary project/executable arguments.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { registerWorkspace } from '../server/hub/workspaces.mjs';
import { createCheckpoint, verifyBundle } from '../server/hub/checkpoints.mjs';
import { readContext } from '../server/hub/context.mjs';
import { durableNew } from '../server/hub/store.mjs';
import { uuid } from '../server/hub/schema.mjs';
import { launchOwnedProcess } from '../server/runtime/owned-process.mjs';

export async function demonstrateOwnedRuntime() {
  if(process.platform!=='win32')throw new Error('Windows-only owned-job demonstration');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-owned-demo-')),project=path.join(root,'中文项目');
  await fs.mkdir(project);await initializeProject(project,true);
  const {store}=await projectStore(project);let owner;
  try {
    const {workspace}=await registerWorkspace(project,store,true);
    const taskId=uuid(),runId=uuid(),instanceId=uuid();
    await store.transact(uuid(),[
      {type:'task.created',data:{id:taskId,goal:'观察受控测试进程并关联文件交接证据🐙',constraints:'无模型、网络、凭据或已有用户进程',acceptance:'根退出不能冒充全组停止；真实快照仍不授权原生写入'}},
      {type:'run.bound',data:{id:runId,taskId,instanceId,workspaceId:workspace.id,provider:'node-fixture',mode:'native-unverified'}},
    ]);
    owner=await launchOwnedProcess({executable:process.execPath,
      args:[fileURLToPath(new URL('../tests/fixtures/owned-worker.mjs',import.meta.url)),'orphan',project],cwd:project,
      binding:{workspaceId:workspace.id,runId,instanceId,leaseEpoch:0},confirmLaunch:true});
    const start=Date.now();let stillRunning;
    while(Date.now()-start<6000) {
      const hasGrandchild=await fs.stat(path.join(project,'grandchild.heartbeat')).then(()=>true).catch(()=>false);
      const r=await owner.observe();
      if(hasGrandchild&&r.rootExited&&r.activeProcesses>=2){stillRunning=r;break;}await delay(50);
    }
    assert.ok(stillRunning,'Expected root to exit while its child/grandchild remain');
    const stopped=await owner.stop({confirmStop:true});assert.equal(stopped.outcome,'stopped');
    const checkpoint=await createCheckpoint(project,store,taskId,{ownedStopReceipt:stopped});
    const {manifest,integrity}=await verifyBundle(checkpoint.directory);
    const context=await readContext(checkpoint.directory,{confirm:true});
    assert.equal(manifest.processQuiescence,'not_verified');assert.equal(manifest.readiness,'review_required');
    assert.equal(context.safety.runtimeEvidenceVerification,'integrity-only');
    let writerRejected;
    try {await store.transact(uuid(),[{type:'writer.acquired',data:{runId,expectedEpoch:0}}]);}
    catch(e){writerRejected=e.code;}
    assert.equal(writerRejected,'NATIVE_EXECUTION_UNAVAILABLE');
    const result={at:new Date().toISOString(),root,project,node:process.version,platform:process.platform,
      evidenceClass:'windows-job-observed',scope:'owned-job',modelCalls:0,nativeExecutionAllowed:false,
      rootExitedButDescendantsLive:stillRunning,stopped,checkpoint,integrity,
      runtimeEvidence:manifest.runtimeEvidence,processQuiescence:manifest.processQuiescence,
      importedEvidenceVerification:context.safety.runtimeEvidenceVerification,writerRejected};
    await durableNew(path.join(root,'result.json'),JSON.stringify(result,null,2)+'\n');
    return result;
  } finally {
    if(owner){if(owner.isOwned())await owner.stop({confirmStop:true}).catch(()=>{});await owner.dispose();}
    await store.close();
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  if(process.argv.length!==3||process.argv[2]!=='--confirm-owned-fixture')throw new Error('Use --confirm-owned-fixture; only new temporary Node fixtures will be started and stopped');
  demonstrateOwnedRuntime().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e);process.exitCode=1;});
}
