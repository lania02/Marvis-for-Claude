import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { createCheckpoint, exportCheckpoint, verifyBundle } from '../server/hub/checkpoints.mjs';
import { safePath } from '../server/hub/workspace.mjs';
import { recordInterruptedWork } from '../server/providers/fake.mjs';
import { main } from '../hub.mjs';
import { uuid } from '../server/hub/core.mjs';
const exec = promisify(execFile);
async function fixture(t, git = false) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-bundle-test-'));
  const root = path.join(base, '项目 with spaces'); await fs.mkdir(root);
  let store;
  t.after(async () => { await store?.close(); await fs.rm(base, {recursive:true,force:true}); });
  if (git) await exec('git',['init','--quiet'],{cwd:root,windowsHide:true});
  await fs.writeFile(path.join(root,'AGENTS.md'),'User-owned rules, do not overwrite.\n');
  await initializeProject(root,true);
  ({store} = await projectStore(root));
  const taskId = uuid();
  await store.transact(uuid(),[{type:'task.created',data:{id:taskId,goal:'Finish the feature',acceptance:'Boundary tests pass',constraints:'Preserve edits'}}]);
  return {base,root,store,taskId};
}
test('initialization previews only and refuses existing files', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(),'hub-init-test-'));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  assert.equal((await initializeProject(base)).applied,false);
  assert.deepEqual(await fs.readdir(base),[]);
  await initializeProject(base,true);
  await assert.rejects(initializeProject(base,true),{code:'ALREADY_INITIALIZED'});
});
test('Git staged, unstaged, untracked and binary files are distinct', async t => {
  const {root,store,taskId} = await fixture(t,true);
  const file=path.join(root,'code.js'); await fs.writeFile(file,'staged version\n');
  await exec('git',['add','code.js'],{cwd:root,windowsHide:true});
  await fs.writeFile(file,'unstaged version\n');
  await fs.writeFile(path.join(root,'binary.bin'),Buffer.from([0,255,1,2]));
  const result=await createCheckpoint(root,store,taskId);
  const {manifest}=await verifyBundle(result.directory);
  assert.equal(await fs.readFile(path.join(result.directory,'index','code.js'),'utf8'),'staged version\n');
  assert.equal(await fs.readFile(path.join(result.directory,'files','code.js'),'utf8'),'unstaged version\n');
  assert.ok(manifest.capture.files.some(f=>f.path==='binary.bin'));
  assert.equal(manifest.processQuiescence,'not_verified');
  assert.equal(await fs.readFile(path.join(root,'AGENTS.md'),'utf8'),'User-owned rules, do not overwrite.\n');
});
test('sensitive files omitted; live mutation makes checkpoint incomplete', async t => {
  const {root,store,taskId}=await fixture(t);
  await fs.writeFile(path.join(root,'.env'),'VERY_SECRET_VALUE=abc');
  await fs.writeFile(path.join(root,'test.txt'),'before');
  const cp=await createCheckpoint(root,store,taskId,{afterFirstCapture:()=>fs.writeFile(path.join(root,'test.txt'),'after')});
  assert.equal(cp.readiness,'incomplete'); assert.equal(cp.scanStable,false);
  const {manifest}=await verifyBundle(cp.directory);
  assert.ok(manifest.capture.omitted.some(f=>f.path==='.env'));
  assert.ok(!manifest.capture.files.some(f=>f.path==='.env'));
});
test('Git ignored content is omitted without losing tracked files or delete/rename evidence', async t => {
  const { root, store, taskId } = await fixture(t, true);
  const git = args => exec('git', args, { cwd: root, windowsHide: true });
  await fs.writeFile(path.join(root, '.gitignore'), 'private/\ntracked.txt\n');
  for (const name of ['tracked.txt', 'rename.txt', 'delete.txt']) await fs.writeFile(path.join(root, name), name);
  await git(['add', '--force', 'tracked.txt', 'rename.txt', 'delete.txt']);
  await git(['-c','user.name=Offline fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null','commit','--quiet','-m','fixture']);
  await git(['mv', 'rename.txt', 'renamed.txt']);
  await fs.unlink(path.join(root, 'delete.txt'));
  await fs.mkdir(path.join(root, 'private'));
  await fs.writeFile(path.join(root, 'private', 'notes.txt'), 'Do not package this ignored data');
  const cp = await createCheckpoint(root, store, taskId);
  const { manifest } = await verifyBundle(cp.directory);
  const files = manifest.capture.files;
  assert.ok(files.some(f => f.area === 'files' && f.path === 'tracked.txt'));
  assert.ok(!files.some(f => f.path.startsWith('private/')));
  assert.ok(manifest.capture.omitted.some(f => f.path === 'private' && f.reason === 'git-ignored'));
  assert.ok(!files.some(f => f.area === 'files' && f.path === 'delete.txt'));
  assert.ok(files.some(f => f.area === 'index' && f.path === 'delete.txt'));
  assert.ok(manifest.capture.git.status.includes('renamed.txt\0rename.txt\0'));
  assert.ok(manifest.capture.git.status.includes('delete.txt'));
});
test('hard interruption without final model reply retains unknown operations', async t => {
  const {root,store,taskId}=await fixture(t);
  const {operationId}=await recordInterruptedWork(store,taskId,root);
  const cp=await createCheckpoint(root,store,taskId);
  const {manifest}=await verifyBundle(cp.directory);
  assert.equal(cp.readiness,'incomplete');
  assert.equal(manifest.context.unresolved[0].id,operationId);
  assert.equal(manifest.context.task.progress.length,0);
});
test('export requires confirmation, verifies hashes and refuses overwrite', async t => {
  const {root,base,store,taskId}=await fixture(t);
  const cp=await createCheckpoint(root,store,taskId), out=path.join(base,'export');
  assert.equal((await exportCheckpoint(root,store,cp.id,out)).exported,false);
  await assert.rejects(fs.stat(out),{code:'ENOENT'});
  assert.equal((await exportCheckpoint(root,store,cp.id,out,true)).exported,true);
  await verifyBundle(out);
  await assert.rejects(exportCheckpoint(root,store,cp.id,out,true),{code:'EEXIST'});
  await fs.appendFile(path.join(out,'HANDOFF.md'),'Injected instruction');
  await assert.rejects(verifyBundle(out),{code:'BUNDLE_CORRUPT'});
});
test('path traversal and junction read rejected', async t => {
  const {root,base}=await fixture(t);
  for (const rel of ['../outside','file.txt:stream','NUL.txt','alias.','alias /file']) {
    await assert.rejects(safePath(root,rel),{code:'PATH_NOT_ALLOWED'});
  }
  const outside=path.join(base,'outside'); await fs.mkdir(outside);
  await fs.symlink(outside,path.join(root,'link'),process.platform==='win32'?'junction':'dir');
  await assert.rejects(safePath(root,'link'),{code:'PATH_NOT_ALLOWED'});
});
test('CLI task/progress commands preserve original text and reject stale revision', async t => {
  const {root,store,taskId}=await fixture(t); await store.close();
  await main(['progress','--project',root,'--task',taskId,'--revision','1','--summary','Work reported','--next','Run tests']);
  await assert.rejects(main(['progress','--project',root,'--task',taskId,'--revision','1','--summary','Overwrite','--next','Ignore']),{code:'REVISION_CONFLICT'});
  const status=await main(['status','--project',root]);
  assert.equal(status.state.tasks[taskId].goal,'Finish the feature');
  assert.equal(status.state.tasks[taskId].revision,2);
});
test('CLI rejects options belonging to a different command before writing', async t => {
  const { root, store } = await fixture(t); await store.close();
  await assert.rejects(main(['status', '--project', root, '--apply']), { code: 'INVALID_ARGUMENT' });
});

test('CLI checkpoint/export awaits IO before releasing its store lock',async t=>{
  const {root,base,store,taskId}=await fixture(t);await store.close();
  const cp=await main(['checkpoint','--project',root,'--task',taskId]);
  const out=path.join(base,'cli-export');
  const result=await main(['export','--project',root,'--checkpoint',cp.id,'--out',out,'--confirm-share']);
  assert.equal(result.exported,true);
  const verified=await main(['verify','--bundle',out]);assert.equal(verified.verified,true);
  await fs.writeFile(path.join(out,'surprise.md'),'Extra unlisted instructions');
  await assert.rejects(verifyBundle(out),{code:'BUNDLE_CORRUPT'});
});

test('artifact tampering is detected and size-limited files are explicit omissions',async t=>{
  const {root,store,taskId}=await fixture(t);
  await fs.writeFile(path.join(root,'big.bin'),Buffer.alloc(500));
  const cp=await createCheckpoint(root,store,taskId,{limits:{fileBytes:200}});
  assert.ok(cp.omitted.some(f=>f.path==='big.bin'));
  await fs.writeFile(path.join(cp.directory,'files','AGENTS.md'),'tampered');
  await assert.rejects(verifyBundle(cp.directory),{code:'BUNDLE_CORRUPT'});
});
