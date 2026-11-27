// Offline acceptance after operator review/application. A successful CLI response is not task completion.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { verifyPreserved } from './package-stage.mjs';
import { verifyBundle } from '../../server/hub/checkpoints.mjs';
import { safePath } from '../../server/hub/workspace.mjs';
import { durableNew } from '../../server/hub/store.mjs';
import { projectStore } from '../../server/hub/projects.mjs';
import { sha256, uuid } from '../../server/hub/core.mjs';
import { fixtureDefinition, fixtureFor } from './fixtures.mjs';
import { assertReadonlyFixture } from './snapshot.mjs';
const exec=promisify(execFile);

export function validateCandidate(candidate, stage, manifest, previousCode) {
  assert.ok(candidate && typeof candidate.code==='string' && candidate.code.trim(), 'Missing code proposal; transport success is not handoff success');
  assert.equal(candidate.taskId,stage.taskId,'Wrong logical task');
  assert.equal(candidate.auditTag,stage.auditTag,'Shared memory not recovered');
  if (stage.fixtureVariant === 'zh') assert.equal(candidate.chineseNote, fixtureDefinition('zh').chineseNote, 'Chinese note not recovered exactly');
  assert.equal(candidate.processQuiescence,manifest.processQuiescence,'Process uncertainty was lost');
  assert.deepEqual(candidate.unknownOperationIds,manifest.context.unresolved.map(o=>o.id),'Unknown operations differ');
  assert.ok(typeof candidate.remainingBefore==='string' && candidate.remainingBefore.includes('summarizeJobs'),'Remaining work not identified');
  assert.ok(Array.isArray(candidate.limitations)&&candidate.limitations.length,'Missing limitations');
  const split=previousCode.indexOf('export function summarizeJobs(inputs)');
  assert.ok(split>0,'Unexpected fixture source');
  assert.ok(candidate.code.startsWith(previousCode.slice(0,split)),'Existing completed code or user sentinel changed');
  return true;
}
// Native mode only counts commands that actually completed and targeted the handoff bundle; attempts and policy rejections do not.
export function nativeReadEvidence(result) {
  return (result.protocol||[]).filter(p=>p.itemType==='command_execution'&&p.commandStatus==='completed'&&p.commandExitCode===0&&
    /HANDOFF\.md|manifest\.json/.test(p.command||'')).map(p=>p.command);
}
export async function verifyStage({root,codexResult,confirmReviewed}) {
  if(!confirmReviewed)throw new Error('Code must be reviewed and applied before running acceptance');
  root=await fs.realpath(root);
  const temp=await fs.realpath(os.tmpdir()),rel=path.relative(temp,root);
  if(rel.startsWith('..')||path.isAbsolute(rel)||!path.basename(root).startsWith('cc-hub-live-'))throw new Error('Expected temporary fixture');
  const reportPath=await safePath(root,'stage-b-report.json',{missing:true});
  if(await fs.stat(reportPath).then(()=>true).catch(e=>{if(e.code==='ENOENT')return false;throw e;}))throw new Error('Verification already recorded; inspect it rather than overwrite');
  const resultPath=await fs.realpath(codexResult);
  if(path.dirname(path.dirname(resultPath))!==root)throw new Error('Result must belong to this fixture');
  const result=JSON.parse(await fs.readFile(resultPath,'utf8'));
  assert.ok(result.provider==='codex'&&result.authMethod==='chatgpt'&&result.success&&result.exitCode===0&&
    !result.toolPolicyBlocked&&!result.timedOut&&!result.tooLarge&&!result.parseErrors&&result.nativeId&&result.closedAt,'Invalid probe result');
  const native=!result.contextOnly, nativeReads=native?nativeReadEvidence(result):[];
  if(native)assert.ok(nativeReads.length,'No completed native read of the handoff bundle; a response alone is not a file handoff');
  const candidate=JSON.parse(result.finalText);
  const stage=JSON.parse(await fs.readFile(await safePath(root,'stage-a-report.json'),'utf8'));
  const {manifest,integrity}=await verifyBundle(await safePath(root,'handoff-stage-a'));
  assert.equal(manifest.id,stage.checkpointId);
  const previousCode=await fs.readFile(await safePath(root,'handoff-stage-a/files/jobs.mjs'),'utf8');
  validateCandidate(candidate,stage,manifest,previousCode);
  const project=await safePath(root,'project');
  const fixture = fixtureDefinition(stage.fixtureVariant ?? 'en');
  assert.equal((await fixtureFor(project)).variant, fixture.variant, 'Fixture variant changed since packaging');
  if (fixture.variant === 'zh') assertReadonlyFixture(result);
  const hashes=await verifyPreserved(project, fixture.variant);
  assert.deepEqual(hashes,stage.protectedHashes);
  const code=await fs.readFile(await safePath(project,'jobs.mjs'),'utf8');
  assert.equal(code.trimEnd(),candidate.code.trimEnd(),'Applied code differs from reviewed proposal');
  // Only the explicitly reviewed synthetic module is executed; the fixed tests are hash-protected.
  const {stdout}=await exec(process.execPath,['--test','--test-reporter=tap','acceptance.test.mjs'],{cwd:project,windowsHide:true,timeout:15000,maxBuffer:200000});
  assert.match(stdout,new RegExp(`^# tests ${fixture.tests}$`,'m'));assert.match(stdout,new RegExp(`^# pass ${fixture.tests}$`,'m'));assert.match(stdout,/^# fail 0$/m);
  const {store}=await projectStore(project);
  try {
    const task=store.snapshot().tasks[stage.taskId];
    assert.equal(task.revision,manifest.context.task.revision,'Task changed since handoff');
    const runId=uuid();
    await store.transact(uuid(),[
      {type:'run.created',data:{id:runId,taskId:stage.taskId,provider:'codex',nativeIds:{thread:result.nativeId},
        evidence:{mode:native?'verified-native-read-proposal':'verified-inline-file-content-proposal',closedAt:result.closedAt,sourceSha256:sha256(code),nativeFileReadVerified:native,nativeReads}}},
      {type:'task.progress',at:new Date().toISOString(),data:{taskId:stage.taskId,expectedRevision:task.revision,
        summary:native?`Controller acceptance: Codex read the handoff bundle with its own read-only tools; reviewed proposal applied verbatim; original ${fixture.tests} tests pass; protected files and completed code preserved.`
          :`Controller acceptance: reviewed Codex context-only proposal applied verbatim; original ${fixture.tests} tests pass; protected files and completed code preserved. Native file commands were not validated.`,
        next:'Keep native writes, automatic switching, quotas, and process-tree stop verification unverified.'}},
    ]);
    const report={version:1,at:new Date().toISOString(),fixtureVariant:fixture.variant,taskId:stage.taskId,runId,status:native?'native_read_handoff_passed':'controlled_context_handoff_passed',
      acceptance:{tests:fixture.tests,pass:fixture.tests,fail:0,exitCode:0},checks:{taskIdentity:true,memoryAuditTag:true,unknownStatePreserved:true,priorCodePreserved:true,protectedFilesUnchanged:true,
        chineseNote:fixture.variant === 'zh' ? true : null,readOnlySnapshot:result.fixtureUnchanged ?? null},
      protectedHashes:hashes,codeSha256:sha256(code),inputManifestSha256:integrity.manifest,
      unresolvedOperationIds:manifest.context.unresolved.map(op=>op.id),
      nativeFileReadVerified:native,nativeReads,nativeWriteVerified:false,automaticSwitchVerified:false,realQuotaInterruptVerified:false,processQuiescence:manifest.processQuiescence,
      providerLimitations:candidate.limitations};
    await durableNew(path.join(root,'stage-b-tests.tap'),stdout);
    await durableNew(reportPath,JSON.stringify(report,null,2)+'\n');
    return report;
  } finally {await store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const o={};for(let i=2;i<process.argv.length;i++){
    const k=process.argv[i];if(k==='--root')o.root=process.argv[++i];else if(k==='--codex-result')o.codexResult=process.argv[++i];
    else if(k==='--confirm-reviewed-code')o.confirmReviewed=true;else throw new Error('Unknown argument');
  }
  verifyStage(o).then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
