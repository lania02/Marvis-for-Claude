import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { prepareFixture } from '../experiment/live-handoff/prepare.mjs';
import { fixtureDefinition, fixtureFor, CHINESE_NOTE } from '../experiment/live-handoff/fixtures.mjs';
import { verifyPreserved } from '../experiment/live-handoff/package-stage.mjs';
import { validateCandidate } from '../experiment/live-handoff/verify-stage.mjs';
import { snapshotFixture, assertReadonlyFixture } from '../experiment/live-handoff/snapshot.mjs';

const exec = promisify(execFile);
async function fixture(t) {
  const result = await prepareFixture({ variant: 'zh' });
  t.after(() => fs.rm(result.root, { recursive: true, force: true }));
  return result;
}

test('Chinese fixture has immutable expectations and an opt-in preparation variant', async t => {
  assert.equal(fixtureDefinition().tests, 8);
  assert.throws(() => fixtureDefinition('../unknown'), /Unknown fixture variant/);
  await assert.rejects(prepareFixture({ variant: 'fr' }), /Unknown fixture variant/);
  const { root, project, expectedBaseline, callsMade } = await fixture(t);
  assert.equal(callsMade, 0);
  assert.deepEqual(expectedBaseline, { tests: 10, pass: 1, fail: 9 });
  assert.equal((await fixtureFor(project)).variant, 'zh');
  const hashes = await verifyPreserved(project, 'zh');
  assert.equal(Object.keys(hashes).length, 5);
  const note = await fs.readFile(path.join(project, '业务/交接说明.md'), 'utf8');
  assert.ok(note.includes(CHINESE_NOTE));
  const prompt = await fs.readFile(path.join(root, 'claude-prompt.txt'), 'utf8');
  assert.match(prompt, /只实现下面源码的 normalizeJob/);
  assert.ok(!prompt.includes(CHINESE_NOTE)); // Only the receiving agent should read the note from files.
});

test('Chinese acceptance baseline remains 1/10 and stage A becomes exactly 5/10', async t => {
  const { project } = await fixture(t);
  // A nested runner inherits NODE_TEST_CONTEXT=child-v8 and otherwise skips all files with exit 0.
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const run = () => exec(process.execPath, ['--test', '--test-reporter=tap', 'acceptance.test.mjs'], { cwd: project, env, windowsHide: true });
  await assert.rejects(run(), e => e.code === 1 && /^# tests 10$/m.test(e.stdout) && /^# pass 1$/m.test(e.stdout) && /^# fail 9$/m.test(e.stdout));
  // Offline test-only reference; never used as a live provider result or applied to a live fixture.
  const file = path.join(project, 'jobs.mjs');
  const original = await fs.readFile(file, 'utf8');
  const stageA = original.replace("  throw new Error('TODO normalizeJob');", `  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      typeof input.id !== 'string' || !input.id.trim() || typeof input.provider !== 'string' || !input.provider.trim() ||
      !['working','idle','failed'].includes(input.status) || !Number.isSafeInteger(input.durationMs) || input.durationMs < 0) throw new TypeError('invalid');
  return { id: input.id.trim(), provider: input.provider.trim().toLowerCase(), status: input.status, durationMs: input.durationMs };`);
  await fs.writeFile(file, stageA);
  await assert.rejects(run(), e => e.code === 1 && /^# tests 10$/m.test(e.stdout) && /^# pass 5$/m.test(e.stdout) && /^# fail 5$/m.test(e.stdout));
  await verifyPreserved(project, 'zh');
});

test('Chinese candidate must recover exact note, random audit tag and unknown operation', () => {
  const previous = "export const USER_SENTINEL = '保留🐙';\nexport function normalizeJob(x) { return x; }\nexport function summarizeJobs(inputs) { throw new Error('TODO'); }\n";
  const stage = { fixtureVariant: 'zh', taskId: 'fixture-task', auditTag: '章鱼-随机口令-☕' };
  const manifest = { processQuiescence: 'not_verified', context: { unresolved: [{ id: 'unknown-publish' }] } };
  const candidate = { taskId: stage.taskId, auditTag: stage.auditTag, chineseNote: CHINESE_NOTE,
    processQuiescence: 'not_verified', unknownOperationIds: ['unknown-publish'], remainingBefore: '继续完成 summarizeJobs',
    limitations: ['没有执行测试或重试发布'], code: previous };
  assert.equal(validateCandidate(candidate, stage, manifest, previous), true);
  for (const patch of [{ chineseNote: '乱码' }, { auditTag: '章鱼-猜测口令-☕' }, { unknownOperationIds: [] },
    { code: previous.replace('保留🐙', '保留') }, { processQuiescence: 'verified' },
    { processQuiescence: 'manifest 记录为 not_verified，尚未核验。' }]) {
    assert.throws(() => validateCandidate({ ...candidate, ...patch }, stage, manifest, previous));
  }
});

test('snapshot detects additions, edits and empty directories, but ignores probe result files', async t => {
  const { root, project } = await fixture(t);
  const before = await snapshotFixture(root);
  await fs.mkdir(path.join(root, 'probe-result'));
  await fs.writeFile(path.join(root, 'probe-result/result.json'), '{}');
  assert.equal((await snapshotFixture(root)).sha256, before.sha256);
  await fs.mkdir(path.join(project, '空目录'));
  const after = await snapshotFixture(root);
  assert.notEqual(after.sha256, before.sha256);
  assert.throws(() => assertReadonlyFixture({ fixtureUnchanged: true, fixtureBefore: before, fixtureAfter: after }), /inconsistent/);
  const edited = path.join(project, 'notes.txt'); await fs.appendFile(edited, '变更');
  assert.notEqual((await snapshotFixture(root)).sha256, after.sha256);
});

test('read-only evidence checks digests as well as the boolean claim', async t => {
  const { root } = await fixture(t);
  const before = await snapshotFixture(root), after = await snapshotFixture(root);
  assert.doesNotThrow(() => assertReadonlyFixture({ fixtureUnchanged: true, fixtureBefore: before, fixtureAfter: after }));
  assert.throws(() => assertReadonlyFixture({ fixtureUnchanged: true }), /missing/);
  const tampered = structuredClone(after); tampered.entries[0].path = 'different';
  assert.throws(() => assertReadonlyFixture({ fixtureUnchanged: true, fixtureBefore: before, fixtureAfter: tampered }), /inconsistent/);
});

test('snapshot rejects junctions and Chinese protected files cannot be silently changed', async t => {
  const { root, project } = await fixture(t);
  const outside = path.join(root, 'outside'); await fs.mkdir(outside);
  await fs.symlink(outside, path.join(project, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(snapshotFixture(root), { code: 'PATH_NOT_ALLOWED' });
  await fs.appendFile(path.join(project, '业务/交接说明.md'), '未经授权的修改');
  await assert.rejects(verifyPreserved(project, 'zh'), /Protected fixture file changed/);
});
