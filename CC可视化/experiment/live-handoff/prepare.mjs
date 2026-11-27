// Create a recoverable synthetic fixture; no provider calls, no deletion, no business-project writes.
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixtureDefinition } from './fixtures.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
export async function prepareFixture({ variant = 'en' } = {}) {
  const fixture = fixtureDefinition(variant);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), variant === 'zh' ? 'cc-hub-live-中文-' : 'cc-hub-live-'));
  await fs.mkdir(path.join(root, 'project'));
  for (const name of fixture.files) {
    await fs.mkdir(path.dirname(path.join(root, 'project', name)), { recursive: true });
    await fs.copyFile(path.join(fixture.template, name), path.join(root, 'project', name), constants.COPYFILE_EXCL);
  }
  if (variant === 'zh') {
    const spec = await fs.readFile(path.join(fixture.template, 'SPEC.md'), 'utf8');
    const code = await fs.readFile(path.join(fixture.template, 'jobs.mjs'), 'utf8');
    await fs.writeFile(path.join(root, 'claude-prompt.txt'),
      '这是公开合成跨供应商接班实验的阶段 A，不是业务项目。禁止调用工具、读文件、执行命令、联网、委派或写入。只实现下面源码的 normalizeJob；summarizeJobs 必须保留原来的 TODO。逐字保留 USER_SENTINEL 和无关源码。仅返回完整 JavaScript 模块原文，不加 Markdown 围栏或交接总结。下一位 agent 不会收到你的对话。\n\n' + spec + '\n\n初始源码：\n' + code,
      { flag: 'wx', encoding: 'utf8' });
  } else await fs.copyFile(path.join(source, 'claude-prompt.txt'), path.join(root, 'claude-prompt.txt'), constants.COPYFILE_EXCL);
  await fs.copyFile(path.join(source, 'codex-probe.txt'), path.join(root, 'codex-probe.txt'), constants.COPYFILE_EXCL);
  return { root, project: path.join(root, 'project'), variant,
    expectedBaseline: { tests: fixture.tests, pass: 1, fail: fixture.tests - 1 }, callsMade: 0 };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--variant')) throw new Error('Usage: prepare.mjs [--variant en|zh]');
  prepareFixture({ variant: args[1] || 'en' }).then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
