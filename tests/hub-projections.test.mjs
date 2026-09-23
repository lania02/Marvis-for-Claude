import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { renderProjections } from '../server/hub/projections.mjs';
import { uuid } from '../server/hub/core.mjs';

test('generated MD changes are detected and preserved before any overwrite', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'hub-views-test-'));
  let store;
  t.after(async()=>{await store?.close();await fs.rm(root,{recursive:true,force:true});});
  await initializeProject(root,true); ({store}=await projectStore(root));
  const taskId=uuid();
  await store.transact(uuid(),[{type:'task.created',data:{id:taskId,goal:'keep goal',constraints:'',acceptance:'check result'}}]);
  await renderProjections(root,store); await renderProjections(root,store);
  const decisions=path.join(root,'.agent-hub','DECISIONS.md');
  const handoff=path.join(root,'.agent-hub','HANDOFF.md');
  const before=await fs.readFile(handoff,'utf8');
  await fs.writeFile(decisions,'Human-edited content');
  await assert.rejects(renderProjections(root,store),{code:'PROJECTION_CONFLICT'});
  assert.equal(await fs.readFile(decisions,'utf8'),'Human-edited content');
  assert.equal(await fs.readFile(handoff,'utf8'),before);
});

test('memory revision conflicts never promote model claims to facts',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-memory-test-'));let store;
  t.after(async()=>{await store?.close();await fs.rm(root,{recursive:true,force:true});});
  await initializeProject(root,true);({store}=await projectStore(root));
  const mid=uuid();await store.transact(uuid(),[{type:'memory.proposed',data:{id:mid,claim:'Tests passed',source:'agent statement'}}]);
  await store.transact(uuid(),[{type:'memory.revised',data:{id:mid,expectedRevision:1,claim:'Tests not yet verified',source:'review'}}]);
  await assert.rejects(store.transact(uuid(),[{type:'memory.revised',data:{id:mid,expectedRevision:1,claim:'overwrite',source:'old'}}]),{code:'REVISION_CONFLICT'});
  assert.equal(store.snapshot().memories[mid].evidenceStatus,'unverified');
});
