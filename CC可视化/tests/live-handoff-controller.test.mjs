import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageStage, verifyPreserved, preservedNames } from '../experiment/live-handoff/package-stage.mjs';
import { summarizeEvents } from '../experiment/live-handoff/probe.mjs';
import { validateCandidate, verifyStage, nativeReadEvidence } from '../experiment/live-handoff/verify-stage.mjs';

test('handoff packaging requires code review and share confirmations before IO', async () => {
  await assert.rejects(packageStage({}),/confirmation/);
  await assert.rejects(packageStage({confirmReviewed:true}),/confirmation/);
});
test('protected fixture changes block packaging instead of silently updating the acceptance baseline', async t => {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-protected-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const template=fileURLToPath(new URL('../experiment/live-handoff/fixture/',import.meta.url));
  for(const name of preservedNames) await fs.copyFile(path.join(template,name),path.join(root,name));
  const hashes=await verifyPreserved(root);assert.equal(Object.keys(hashes).length,4);
  await fs.appendFile(path.join(root,'notes.txt'),'changed');
  await assert.rejects(verifyPreserved(root),/Protected fixture file changed: notes.txt/);
});
test('Codex file-read evidence retains commands and statuses with bounded redacted output', () => {
  const r=summarizeEvents('codex',[
    {type:'item.completed',item:{type:'command_execution',command:'Get-Content HANDOFF.md',status:'completed',exit_code:0,aggregated_output:'Task file\nBearer synthetic-secret\n'+'x'.repeat(20000)}},
  ]);
  assert.equal(r.protocol[0].command,'Get-Content HANDOFF.md');
  assert.equal(r.protocol[0].commandExitCode,0);
  assert.ok(r.protocol[0].commandOutput.length<=16000);
  assert.ok(!r.protocol[0].commandOutput.includes('synthetic-secret'));
});

const priorCode="export const USER_SENTINEL = 'keep';\nexport function normalizeJob(x) { return x; }\nexport function summarizeJobs(inputs) { throw new Error('TODO'); }\n";
const stage={taskId:'task-synthetic',auditTag:'audit-synthetic'};
const manifest={processQuiescence:'not_verified',context:{unresolved:[]}};
const candidate=()=>({taskId:stage.taskId,auditTag:stage.auditTag,processQuiescence:'not_verified',unknownOperationIds:[],
  remainingBefore:'summarizeJobs remains unfinished',limitations:['Not executed'],code:priorCode});
test('transport-complete response with no code is not accepted as a handoff', () => {
  assert.throws(()=>validateCandidate({...candidate(),code:null},stage,manifest,priorCode),/Missing code proposal/);
});
test('handoff assessment binds task identity and recovered memory tag', () => {
  assert.equal(validateCandidate(candidate(),stage,manifest,priorCode),true);
  assert.throws(()=>validateCandidate({...candidate(),taskId:'other'},stage,manifest,priorCode),/Wrong logical task/);
  assert.throws(()=>validateCandidate({...candidate(),auditTag:'guessed'},stage,manifest,priorCode),/Shared memory not recovered/);
});
test('handoff assessment preserves prior code and does not silently clear uncertainty', () => {
  assert.throws(()=>validateCandidate({...candidate(),code:priorCode.replace("'keep'","'changed'")},stage,manifest,priorCode),/Existing completed code/);
  assert.throws(()=>validateCandidate({...candidate(),processQuiescence:'verified'},stage,manifest,priorCode),/Process uncertainty/);
  assert.throws(()=>validateCandidate(candidate(),stage,{...manifest,context:{unresolved:[{id:'unknown-op'}]}},priorCode),/Unknown operations differ/);
});
test('native handoff evidence counts only completed reads of the bundle, not attempts or policy rejections', () => {
  const cmd=(command,status,exit)=>({itemType:'command_execution',command,commandStatus:status,commandExitCode:exit});
  assert.deepEqual(nativeReadEvidence({protocol:[
    cmd('Get-Content HANDOFF.md','in_progress',null),   // attempt only
    cmd('Get-Content manifest.json','failed',1),        // rejected/failed
    cmd('Get-Content jobs.mjs','completed',0),          // real read, but not the handoff bundle
  ]}),[]);
  assert.deepEqual(nativeReadEvidence({protocol:[cmd('Get-Content ..\\handoff-stage-a\\HANDOFF.md','completed',0)]}),
    ['Get-Content ..\\handoff-stage-a\\HANDOFF.md']);
});
test('acceptance runner requires code review confirmation before IO or code execution', async () => {
  await assert.rejects(verifyStage({}),/reviewed and applied/);
});
