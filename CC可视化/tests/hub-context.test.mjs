import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { initializeProject, projectStore } from '../server/hub/projects.mjs';
import { createCheckpoint, exportCheckpoint, verifyBundle } from '../server/hub/checkpoints.mjs';
import { readContext, serializeContext, CONTEXT_LIMITS } from '../server/hub/context.mjs';
import { renderProjections } from '../server/hub/projections.mjs';
import { uuid, sha256 } from '../server/hub/core.mjs';
import { recordInterruptedWork } from '../server/providers/fake.mjs';
import { main } from '../hub.mjs';

const exec = promisify(execFile);
const sourceText = '\uFEFF// 保留已有改动 🐙\r\nexport const 名称 = "咖啡与游戏";\r\n';
const goal = '继续实现中文报表，不覆盖同事修改';
const sourcePath = '代码/任务.mjs';

async function fixture(t, { git = false } = {}) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-context-test-'));
  const root = path.join(base, '中文 项目');
  await fs.mkdir(root);
  let store;
  t.after(async () => { await store?.close(); await fs.rm(base, { recursive: true, force: true }); });
  if (git) await exec('git', ['init', '--quiet'], { cwd: root, windowsHide: true });
  await fs.mkdir(path.join(root, '代码'));
  await fs.writeFile(path.join(root, sourcePath), sourceText);
  await fs.writeFile(path.join(root, 'notes.txt'), 'This body should not appear in the preview.');
  await initializeProject(root, true);
  ({ store } = await projectStore(root));
  const taskId = uuid();
  await store.transact(uuid(), [
    { type: 'task.created', data: { id: taskId, goal, acceptance: '中文名称逐字保留；固定测试通过', constraints: '不得修改已有接口' } },
    { type: 'memory.proposed', data: { id: uuid(), claim: '保留咖啡区域', source: '合成中文 fixture；未独立核实' } },
  ]);
  return { root, base, store, taskId };
}

test('context preview verifies the bundle without printing task, memory or source bodies', async t => {
  const { root, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  // This works while the writer lock is held: reading context opens no Hub store.
  const preview = await main(['context', '--bundle', cp.directory]);
  assert.equal(preview.emitted, false);
  assert.equal(preview.withinBudget, true);
  assert.ok(preview.selectedFiles.some(f => f.path === `files/${sourcePath}`));
  const text = JSON.stringify(preview);
  for (const body of [goal, '咖啡与游戏', '保留咖啡区域', 'This body should not appear']) assert.ok(!text.includes(body));
  assert.equal(preview.processQuiescence, 'not_verified');
});

test('confirmed context retains exact UTF-8 text, BOM, CRLF and uncertain operations', async t => {
  const { root, store, taskId } = await fixture(t);
  const { operationId } = await recordInterruptedWork(store, taskId, root);
  const cp = await createCheckpoint(root, store, taskId);
  const result = await readContext(cp.directory, { confirm: true });
  const source = result.artifacts.find(f => f.path === `files/${sourcePath}`);
  assert.equal(source.content, sourceText);
  assert.equal(sha256(Buffer.from(source.content, 'utf8')), source.sha256);
  assert.equal(result.manifest.context.task.goal, goal);
  assert.equal(result.manifest.context.memories[0].evidenceStatus, 'unverified');
  assert.equal(result.manifest.context.unresolved[0].id, operationId);
  assert.equal(result.manifest.readiness, 'incomplete');
  assert.equal(result.safety.processQuiescence, 'not_verified');
  assert.equal(result.safety.taskVerified, false);
  assert.equal(result.safety.liveWorkspaceVerified, false);
  assert.equal(result.safety.replayTools, false);
  assert.deepEqual(await fs.readFile(path.join(root, sourcePath)), Buffer.from(sourceText));
});

test('file selection keeps index and worktree distinct, includes all metadata, and does not claim redaction', async t => {
  const { root, store, taskId } = await fixture(t, { git: true });
  await exec('git', ['-c', 'core.autocrlf=false', 'add', sourcePath], { cwd: root, windowsHide: true });
  await fs.writeFile(path.join(root, sourcePath), '// 工作区更新\n');
  const cp = await createCheckpoint(root, store, taskId);
  const result = await main(['context', '--bundle', cp.directory,
    '--file', `index/${sourcePath}`, '--file', `files/${sourcePath}`, '--confirm-share']);
  assert.equal(result.artifacts.length, 2);
  assert.equal(result.artifacts.find(f => f.path.startsWith('index/')).content, sourceText);
  assert.equal(result.artifacts.find(f => f.path.startsWith('files/')).content, '// 工作区更新\n');
  assert.ok(result.excludedArtifacts.includes('files/notes.txt'));
  assert.equal(result.manifest.context.memories.length, 1);
  const preview = await readContext(cp.directory, { files: [`files/${sourcePath}`] });
  assert.match(preview.warning, /not a redacted export/);
});

test('byte budget covers the entire UTF-8 JSON output and never truncates', async t => {
  const { root, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const preview = await readContext(cp.directory);
  const result = await readContext(cp.directory, { maxBytes: preview.requiredBytes, confirm: true });
  assert.equal(Buffer.byteLength(serializeContext(result)), preview.requiredBytes);
  assert.ok(preview.requiredBytes > serializeContext(result).length); // Chinese byte count, not JS length
  const small = await readContext(cp.directory, { maxBytes: preview.requiredBytes - 1 });
  assert.equal(small.withinBudget, false);
  await assert.rejects(readContext(cp.directory, { maxBytes: small.maxBytes, confirm: true }),
    e => e.code === 'CONTEXT_TOO_LARGE' && e.details.requiredBytes === preview.requiredBytes);
});

test('binary and malformed UTF-8 are explicit blockers, not replacement characters or silent omissions', async t => {
  const { root, store, taskId } = await fixture(t);
  await fs.writeFile(path.join(root, 'binary.bin'), Buffer.from([65, 0, 66]));
  await fs.writeFile(path.join(root, 'invalid.txt'), Buffer.from([0xe4, 0xb8]));
  const cp = await createCheckpoint(root, store, taskId);
  const preview = await readContext(cp.directory);
  assert.deepEqual(preview.unsupported, [
    { path: 'files/binary.bin', reason: 'binary-control-character' },
    { path: 'files/invalid.txt', reason: 'invalid-utf8' },
  ]);
  assert.equal(preview.requiredBytes, null);
  assert.equal(preview.withinBudget, false);
  await assert.rejects(readContext(cp.directory, { confirm: true }), { code: 'CONTEXT_NOT_TEXT' });
  const selected = await readContext(cp.directory, { files: [`files/${sourcePath}`], confirm: true });
  assert.equal(selected.artifacts.length, 1);
  assert.ok(selected.excludedArtifacts.includes('files/invalid.txt'));
});

test('context rejects illegal flags, selection paths and budgets before reading disk', async () => {
  for (const value of ['0', '-1', '1.5', '1e6', 'Infinity', String(CONTEXT_LIMITS.maxBytes + 1), '99999999999999999999']) {
    await assert.rejects(main(['context', '--bundle', 'nonexistent', '--max-bytes', value]), { code: 'INVALID_ARGUMENT' });
  }
  for (const file of ['../escape', 'files/../escape', 'files/link:stream', 'files/NUL.txt']) {
    await assert.rejects(main(['context', '--bundle', 'nonexistent', '--file', file]), { code: 'PATH_NOT_ALLOWED' });
  }
  for (const args of [
    ['context', '--bundle', 'nonexistent', '--project', 'other'],
    ['verify', '--bundle', 'nonexistent', '--file', 'files/a'],
    ['context', '--bundle', 'nonexistent', '--file', 'files/a', '--file', 'files/a'],
    ['context', '--bundle', 'nonexistent', '--file', 'HANDOFF.md'],
    ['context', '--bundle', 'nonexistent', '--confirm-share', '--confirm-share'],
  ]) await assert.rejects(main(args), { code: 'INVALID_ARGUMENT' });
});

test('unknown selections and corruption of unselected files block context', async t => {
  const { root, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  await assert.rejects(readContext(cp.directory, { files: ['files/missing.txt'] }), { code: 'CONTEXT_FILE_NOT_FOUND' });
  await fs.writeFile(path.join(cp.directory, 'files/notes.txt'), 'tampered');
  await assert.rejects(readContext(cp.directory, { files: [`files/${sourcePath}`], confirm: true }), { code: 'BUNDLE_CORRUPT' });
});

test('verified contents are a byte snapshot; subsequent disk changes do not change returned bytes', async t => {
  const { root, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const verified = await verifyBundle(cp.directory, { includeContents: true });
  await fs.writeFile(path.join(cp.directory, `files/${sourcePath}`), 'later change');
  assert.deepEqual(verified.entries.get(`files/${sourcePath}`), Buffer.from(sourceText));
  await assert.rejects(verifyBundle(cp.directory), { code: 'BUNDLE_CORRUPT' });
});

test('legacy BOM-less handoff verifies and exports with identical entrypoint bytes', async t => {
  const { root, base, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const handoffPath = path.join(cp.directory, 'HANDOFF.md');
  const legacy = (await fs.readFile(handoffPath, 'utf8')).replace(/^\uFEFF/, '').replace(/^Text encoding:.*\n\n/m, '');
  await fs.writeFile(handoffPath, legacy);
  const integrityPath = path.join(cp.directory, 'integrity.json');
  const integrity = JSON.parse(await fs.readFile(integrityPath, 'utf8'));
  integrity.handoff = sha256(legacy);
  await fs.writeFile(integrityPath, JSON.stringify(integrity) + '\n');
  await verifyBundle(cp.directory);
  const out = path.join(base, 'legacy-export');
  await exportCheckpoint(root, store, cp.id, out, true);
  assert.deepEqual(await fs.readFile(path.join(out, 'HANDOFF.md')), Buffer.from(legacy));
  assert.deepEqual(await fs.readFile(path.join(out, 'manifest.json')), await fs.readFile(path.join(cp.directory, 'manifest.json')));
  assert.equal((await readContext(out, { confirm: true })).handoff, legacy);
});

test('generated Markdown has a UTF-8 BOM while JSON and source bytes remain unchanged', async t => {
  const { root, store, taskId } = await fixture(t);
  const generated = await renderProjections(root, store);
  await renderProjections(root, store);
  const cp = await createCheckpoint(root, store, taskId);
  for (const file of [path.join(cp.directory, 'HANDOFF.md'), path.join(root, '.agent-hub/PROJECT.md'),
    ...generated.generated.map(rel => path.join(root, rel))]) {
    assert.deepEqual((await fs.readFile(file)).subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]));
  }
  assert.equal((await fs.readFile(path.join(cp.directory, 'manifest.json')))[0], 0x7b);
  assert.deepEqual(await fs.readFile(path.join(cp.directory, `files/${sourcePath}`)), Buffer.from(sourceText));
});

test('old unmodified projection ledger upgrades to BOM without overwriting manual edits', async t => {
  const { root, store } = await fixture(t);
  const { generated } = await renderProjections(root, store);
  const ledgerPath = path.join(root, '.agent-hub/local/projections.json');
  const ledger = JSON.parse(await fs.readFile(ledgerPath, 'utf8'));
  for (const rel of generated) {
    const file = path.join(root, rel);
    const old = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    await fs.writeFile(file, old); ledger.hashes[rel] = sha256(old);
  }
  await fs.writeFile(ledgerPath, JSON.stringify(ledger));
  await renderProjections(root, store);
  assert.equal((await fs.readFile(path.join(root, generated[0]), 'utf8'))[0], '\uFEFF');
  await fs.appendFile(path.join(root, generated[0]), '\n人工修改，必须保留');
  await assert.rejects(renderProjections(root, store), { code: 'PROJECTION_CONFLICT' });
  assert.match(await fs.readFile(path.join(root, generated[0]), 'utf8'), /人工修改，必须保留/);
});

test('CLI stdout is lossless UTF-8 JSON and a denied context writes no partial stdout', async t => {
  const { root, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const cli = fileURLToPath(new URL('../hub.mjs', import.meta.url));
  const { stdout } = await exec(process.execPath, [cli, 'context', '--bundle', cp.directory, '--confirm-share'], { encoding: 'buffer', windowsHide: true });
  const result = JSON.parse(stdout.toString('utf8'));
  assert.equal(result.manifest.context.task.goal, goal);
  assert.equal(stdout.length, (await readContext(cp.directory)).requiredBytes);
  await assert.rejects(exec(process.execPath, [cli, 'context', '--bundle', cp.directory, '--confirm-share', '--max-bytes', '1'], { windowsHide: true }),
    e => e.code === 1 && e.stdout === '' && JSON.parse(e.stderr).code === 'CONTEXT_TOO_LARGE');
});

test('context file output previews, writes UTF-8 exactly, refuses overwrite and bundle pollution', async t => {
  const { root, base, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const output = path.join(base, '接班上下文.json');
  const args = ['context', '--bundle', cp.directory, '--out', output];
  const preview = await main(args);
  assert.equal(preview.written, false);
  await assert.rejects(fs.stat(output), { code: 'ENOENT' });
  const receipt = await main([...args, '--confirm-share']);
  assert.equal(receipt.written, true);
  assert.equal(receipt.providerContacted, false);
  const bytes = await fs.readFile(output);
  assert.equal(bytes.length, preview.requiredBytes);
  assert.equal(receipt.bytes, bytes.length);
  assert.equal(bytes[0], 0x7b); // JSON UTF-8, not UTF-16 / BOM
  assert.equal(JSON.parse(bytes).manifest.context.task.goal, goal);
  await assert.rejects(main([...args, '--confirm-share']), { code: 'EEXIST' });
  assert.deepEqual(await fs.readFile(output), bytes);
  await assert.rejects(main(['context', '--bundle', cp.directory, '--out', path.join(cp.directory, 'context.json'), '--confirm-share']), { code: 'PATH_NOT_ALLOWED' });
  const small = path.join(base, 'too-small.json');
  await assert.rejects(main(['context', '--bundle', cp.directory, '--out', small, '--max-bytes', '1', '--confirm-share']), { code: 'CONTEXT_TOO_LARGE' });
  await assert.rejects(fs.stat(small), { code: 'ENOENT' });
  await verifyBundle(cp.directory);
});

test('context file output rejects junction parents and metadata cannot use invalid UTF-8', async t => {
  const { root, base, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const outputDir = path.join(base, 'outputs'); await fs.mkdir(outputDir);
  const link = path.join(base, 'alias');
  await fs.symlink(outputDir, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(main(['context', '--bundle', cp.directory, '--out', path.join(link, 'context.json'), '--confirm-share']), { code: 'PATH_NOT_ALLOWED' });
  assert.deepEqual(await fs.readdir(outputDir), []);
  // Even a matching integrity hash must not authorize lossy metadata decoding.
  const raw = Buffer.concat([Buffer.from('{"version":1,"comment":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  await fs.writeFile(path.join(cp.directory, 'manifest.json'), raw);
  const integrity = JSON.parse(await fs.readFile(path.join(cp.directory, 'integrity.json'), 'utf8'));
  integrity.manifest = sha256(raw);
  await fs.writeFile(path.join(cp.directory, 'integrity.json'), JSON.stringify(integrity));
  await assert.rejects(readContext(cp.directory), { code: 'BUNDLE_CORRUPT' });
});

test('Windows PowerShell 5.1 reads new Chinese handoff by default and UTF-8 JSON explicitly', { skip: process.platform !== 'win32' }, async t => {
  const { root, store, taskId } = await fixture(t);
  const cp = await createCheckpoint(root, store, taskId);
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const script = `$ErrorActionPreference = 'Stop'\n` +
    `$handoffText = Get-Content -LiteralPath ${quote(path.join(cp.directory, 'HANDOFF.md'))} -Raw\n` +
    `$manifestText = Get-Content -LiteralPath ${quote(path.join(cp.directory, 'manifest.json'))} -Raw -Encoding UTF8\n` +
    `$sourceText = Get-Content -LiteralPath ${quote(path.join(cp.directory, `files/${sourcePath}`))} -Raw -Encoding UTF8\n` +
    `@{ version = $PSVersionTable.PSVersion.ToString(); handoff = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($handoffText)); manifest = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($manifestText)); source = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($sourceText)) } | ConvertTo-Json -Compress`;
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 15000 });
  const read = JSON.parse(stdout.trim());
  assert.match(read.version, /^5\.1\./);
  t.diagnostic(`Verified Windows PowerShell ${read.version}`);
  assert.equal(Buffer.from(read.handoff, 'base64').toString('utf8'), (await fs.readFile(path.join(cp.directory, 'HANDOFF.md'), 'utf8')).replace(/^\uFEFF/, ''));
  assert.equal(JSON.parse(Buffer.from(read.manifest, 'base64')).context.task.goal, goal);
  assert.equal(Buffer.from(read.source, 'base64').toString('utf8'), sourceText.replace(/^\uFEFF/, ''));
});
