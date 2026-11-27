// Bounded before/after observations of this synthetic fixture only, not a process-stop guarantee.
import fs from 'node:fs/promises';
import { safePath } from '../../server/hub/workspace.mjs';
import { canonical, sha256 } from '../../server/hub/core.mjs';

export function assertReadonlyFixture(result) {
  if (result.fixtureUnchanged !== true || !Array.isArray(result.fixtureBefore?.entries) || !Array.isArray(result.fixtureAfter?.entries) ||
      result.fixtureBefore.sha256 !== sha256(canonical(result.fixtureBefore.entries)) ||
      result.fixtureAfter.sha256 !== sha256(canonical(result.fixtureAfter.entries)) ||
      result.fixtureBefore.sha256 !== result.fixtureAfter.sha256) throw new Error('Read-only fixture snapshots missing, changed or inconsistent');
}

export async function snapshotFixture(root) {
  const entries = [];
  async function visit(rel) {
    if (entries.length >= 1000) throw new Error('Synthetic fixture snapshot entry limit exceeded');
    const file = await safePath(root, rel), before = await fs.lstat(file);
    if (before.isDirectory()) {
      entries.push({ path: rel, type: 'directory' });
      for (const name of (await fs.readdir(file)).sort()) await visit(`${rel}/${name}`);
    } else {
      if (!before.isFile() || before.size > 2 * 1024 * 1024) throw new Error('Snapshot expects small regular fixture files');
      const bytes = await fs.readFile(file), after = await fs.lstat(file);
      if (bytes.length !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error('Fixture changed while taking snapshot');
      await safePath(root, rel);
      entries.push({ path: rel, type: 'file', bytes: bytes.length, sha256: sha256(bytes) });
    }
  }
  await visit('project');
  const bundle = await safePath(root, 'handoff-stage-a', { missing: true });
  const exists = await fs.lstat(bundle).then(() => true).catch(e => { if (e.code === 'ENOENT') return false; throw e; });
  if (exists) await visit('handoff-stage-a');
  return { sha256: sha256(canonical(entries)), entries };
}
