// Reproducible offline demo. Creates only a new temporary synthetic Hub; no provider or native process calls.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { registerWorkspace } from '../server/hub/workspaces.mjs';
import { durableNew } from '../server/hub/store.mjs';
import { uuid } from '../server/hub/schema.mjs';
import { handoffStatus } from '../server/hub/control-state.mjs';
import { createSimulatedPair, fakeStopEvent, fakeAdvanceEvent } from '../server/providers/fake.mjs';

export async function demonstrateHandoff() {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-handoff-demo-')), cases=[];
  for(const unknown of [false,true]) {
    const project=path.join(root,unknown?'unknown-operation':'happy-path');await fs.mkdir(project);await initializeProject(project,true);
    const {store}=await projectStore(project);
    try {
      const w=await registerWorkspace(project,store,true),pair=await createSimulatedPair(store,w.workspace.id),handoffId=uuid();
      const at=()=>new Date().toISOString();
      const send=e=>store.transact(uuid(),[e]);
      if(unknown) {
        const op=uuid();
        await store.transact(uuid(),[
          {type:'operation.recorded',data:{id:op,runId:pair.sourceRunId,leaseEpoch:1,risk:'external',description:'Synthetic deploy outcome unknown; no actual external call'}},
          {type:'operation.result',data:{id:op,status:'unknown'}},
        ]);
      }
      await send({type:'handoff.requested',at:at(),data:{id:handoffId,...pair,taskRevision:1,sourceEpoch:1}});
      const stages=['requested'];
      while(store.snapshot().handoffs[handoffId].stage!=='ready_to_activate') {
        if(store.snapshot().handoffs[handoffId].stage==='draining')await send(fakeStopEvent(store.snapshot(),pair.sourceRunId,at()));
        await send(fakeAdvanceEvent(store.snapshot(),handoffId,at()));stages.push(store.snapshot().handoffs[handoffId].stage);
      }
      let rejectedCode=null;
      try {await send(fakeAdvanceEvent(store.snapshot(),handoffId,at()));stages.push('active');}
      catch(e) {if(!unknown||e.code!=='HANDOFF_BLOCKED')throw e;rejectedCode=e.code;}
      assert.equal(store.snapshot().handoffs[handoffId].stage,unknown?'ready_to_activate':'active');
      const status=handoffStatus(store.snapshot(),handoffId,at());
      cases.push({name:unknown?'unknown-operation':'happy-path',project,stages,rejectedCode,status,
        lease:store.snapshot().leases[w.workspace.id]});
    } finally {await store.close();}
  }
  const result={at:new Date().toISOString(),root,nativeExecutionAllowed:false,callsMade:0,
    evidenceClass:'synthetic-contract-only',cases};
  await durableNew(path.join(root,'result.json'),JSON.stringify(result,null,2)+'\n');return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  if(process.argv.length!==2)throw new Error('This demo takes no arguments and never accepts a user project path');
  demonstrateHandoff().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
