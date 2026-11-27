import fs from 'node:fs/promises';
import path from 'node:path';
import { rootOf, safePath, normalized } from './workspace.mjs';
import { durableNew, openStore } from './store.mjs';
import { uuid, requireThat } from './core.mjs';
import { markdownUtf8 } from './encoding.mjs';
import { verifyWorkspaceIdentity } from './workspaces.mjs';

export async function initializeProject(inputRoot, apply = false) {
  const root = await rootOf(inputRoot);
  const hub = await safePath(root, '.agent-hub', { missing: true });
  const existing = await fs.lstat(hub).then(() => true).catch(e => { if (e.code === 'ENOENT') return false; throw e; });
  requireThat(!existing, 'ALREADY_INITIALIZED', '.agent-hub already exists; refusing to overwrite');
  const preview = { root, writes: ['.agent-hub/project.json', '.agent-hub/PROJECT.md', '.agent-hub/.gitignore', '.agent-hub/local/'], touchesAgentRules: false };
  if (!apply) return { applied: false, ...preview };
  await fs.mkdir(hub); // exclusive: racing initializers fail, no recursive overwrite
  const project = { id: uuid(), schemaVersion: 1, root, createdAt: new Date().toISOString() };
  await durableNew(path.join(hub, '.gitignore'), 'local/\n');
  await durableNew(path.join(hub, 'project.json'), JSON.stringify(project, null, 2) + '\n');
  await durableNew(path.join(hub, 'PROJECT.md'), markdownUtf8('# Shared project context\n\nAdd human-approved goals, architecture and constraints here.\nExisting AGENTS.md / CLAUDE.md remain authoritative and are not modified by Hub.\n'));
  const store = await openStore(path.join(hub, 'local'));
  try { await store.transact(uuid(), [{ type: 'project.created', data: project }]); }
  finally { await store.close(); }
  return { applied: true, ...preview, project };
}

export async function projectStore(inputRoot) {
  const root = await rootOf(inputRoot);
  const config = await safePath(root, '.agent-hub/project.json');
  const project = JSON.parse(await fs.readFile(config, 'utf8'));
  requireThat(project.schemaVersion === 1 && normalized(project.root) === normalized(root),
    'PROJECT_IDENTITY_MISMATCH', 'Project was copied/moved or has an unsupported version; explicit reassociation is required');
  const local = await safePath(root, '.agent-hub/local');
  const store = await openStore(local);
  if (store.snapshot().project?.id !== project.id || normalized(store.snapshot().project.root) !== normalized(root)) {
    await store.close();
    requireThat(false, 'PROJECT_IDENTITY_MISMATCH', 'Project configuration and journal disagree');
  }
  try { await verifyWorkspaceIdentity(root, store.snapshot()); }
  catch (e) { await store.close(); throw e; }
  return { root, project, store };
}
