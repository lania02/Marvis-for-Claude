import fs from 'node:fs/promises';
import os from 'node:os';
import { rootOf, normalized } from './workspace.mjs';
import { uuid, canonical, sha256, requireThat } from './schema.mjs';

// Local directory identity, not file-content integrity or an OS containment guarantee.
export async function observeWorkspace(inputRoot) {
  const root = await rootOf(inputRoot);
  const stat = await fs.stat(root, { bigint: true });
  requireThat(stat.isDirectory() && stat.ino > 0n, 'WORKSPACE_IDENTITY_UNAVAILABLE', 'Directory identity cannot be established');
  const identity = { version: 1, canonicalPath: normalized(root), host: os.hostname(),
    device: String(stat.dev), fileId: String(stat.ino), birthtimeNs: String(stat.birthtimeNs) };
  return { identity, fingerprint: sha256(canonical(identity)) };
}

export async function verifyWorkspaceIdentity(inputRoot, state) {
  if (!Object.keys(state.workspaces).length) return; // V0 journals remain readable without implicit migration.
  const actual = await observeWorkspace(inputRoot);
  for (const w of Object.values(state.workspaces)) requireThat(w.projectId === state.project.id && w.fingerprint === actual.fingerprint,
    'WORKSPACE_IDENTITY_MISMATCH', 'Registered directory identity changed; no automatic rebind or lease recovery');
}

export async function registerWorkspace(inputRoot, store, apply = false) {
  const state = store.snapshot(), observed = await observeWorkspace(inputRoot);
  requireThat(normalized(state.project.root) === observed.identity.canonicalPath, 'PROJECT_IDENTITY_MISMATCH', 'Workspace must be the registered root');
  const existing = Object.values(state.workspaces).find(w => w.fingerprint === observed.fingerprint);
  if (existing) return { applied: false, alreadyRegistered: true, workspace: existing, nativeExecutionAllowed: false };
  requireThat(!Object.keys(state.workspaces).length, 'WORKSPACE_IDENTITY_MISMATCH', 'Explicit reassociation is not implemented');
  const preview = { projectId: state.project.id, ...observed, nativeExecutionAllowed: false, authority: 'identity-only',
    note: 'Does not stop, launch or authorize an agent. Simulation control events remain internal.' };
  if (!apply) return { applied: false, ...preview };
  const workspaceId = uuid();
  await store.transact(uuid(), [{ type: 'workspace.registered', data: { id: workspaceId, projectId: state.project.id, ...observed } }]);
  return { applied: true, ...preview, workspace: store.snapshot().workspaces[workspaceId] };
}
