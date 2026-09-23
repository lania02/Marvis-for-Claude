// Create a recoverable synthetic fixture; no provider calls, no deletion, no business-project writes.
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const source = path.dirname(fileURLToPath(import.meta.url));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-hub-live-'));
await fs.mkdir(path.join(root, 'project'));
for (const name of ['fixture.json','jobs.mjs','SPEC.md','notes.txt','acceptance.test.mjs']) {
  await fs.copyFile(path.join(source,'fixture',name), path.join(root,'project',name), constants.COPYFILE_EXCL);
}
for (const name of ['claude-prompt.txt','codex-probe.txt']) {
  await fs.copyFile(path.join(source,name), path.join(root,name), constants.COPYFILE_EXCL);
}
console.log(JSON.stringify({ root, project: path.join(root,'project'), expectedBaseline: { tests:8, pass:1, fail:7 }, callsMade:0 },null,2));
