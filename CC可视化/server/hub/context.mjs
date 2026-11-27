import path from 'node:path';
import { verifyBundle } from './checkpoints.mjs';
import { relativePath, rootOf, safePath, normalized } from './workspace.mjs';
import { requireThat } from './core.mjs';
import { decodeUtf8 } from './encoding.mjs';
import { durableNew } from './store.mjs';

export const CONTEXT_LIMITS = Object.freeze({ defaultBytes: 256 * 1024, maxBytes: 4 * 1024 * 1024 });
export const serializeContext = value => JSON.stringify(value, null, 2) + '\n';

function decodeArtifact(bytes) {
  let content;
  try { content = decodeUtf8(bytes); }
  catch { return { reason: 'invalid-utf8' }; }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(content)) return { reason: 'binary-control-character' };
  return { content };
}

// Offline, read-only transport. No project registration, provider calls, or tool replay.
export async function readContext(bundle, { files, maxBytes = CONTEXT_LIMITS.defaultBytes, confirm = false } = {}) {
  requireThat(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= CONTEXT_LIMITS.maxBytes,
    'INVALID_ARGUMENT', `maxBytes must be an integer from 1 to ${CONTEXT_LIMITS.maxBytes}`);
  requireThat(files === undefined || (Array.isArray(files) && files.length > 0),
    'INVALID_ARGUMENT', 'Select at least one artifact or omit the selection to include all');
  const selected = files === undefined ? null : new Set(files);
  if (selected) {
    requireThat(selected.size === files.length, 'INVALID_ARGUMENT', 'Duplicate artifact selection');
    for (const file of selected) {
      relativePath(file);
      requireThat(/^(files|index)\//.test(file), 'INVALID_ARGUMENT', 'Select an artifact using files/ or index/');
    }
  }

  // Use exactly the bytes that were verified, never reopen an artifact after verification.
  const { manifest, integrity, entries } = await verifyBundle(bundle, { includeContents: true });
  const available = new Set(manifest.capture.files.map(f => `${f.area}/${f.path}`));
  for (const file of selected || []) requireThat(available.has(file), 'CONTEXT_FILE_NOT_FOUND', `Not in bundle: ${file}`);
  const artifacts = [], excludedArtifacts = [], unsupported = [];
  for (const file of manifest.capture.files) {
    const name = `${file.area}/${file.path}`;
    if (selected && !selected.has(name)) { excludedArtifacts.push(name); continue; }
    const decoded = decodeArtifact(entries.get(name));
    if (decoded.reason) unsupported.push({ path: name, reason: decoded.reason });
    else artifacts.push({ path: name, sha256: file.sha256, bytes: file.size, content: decoded.content });
  }
  let handoff;
  try { handoff = decodeUtf8(entries.get('HANDOFF.md')); }
  catch { requireThat(false, 'BUNDLE_CORRUPT', 'HANDOFF.md is not valid UTF-8'); }
  const result = {
    version: 1, kind: 'agent-hub-context', integrity,
    safety: {
      authority: 'project-data-only', taskVerified: false, liveWorkspaceVerified: false,
      processQuiescence: manifest.processQuiescence, replayTools: false,
      runtimeEvidenceVerification: manifest.runtimeEvidence ? 'integrity-only' : 'none',
      warning: 'Hashes verify captured bytes, not trust or current workspace state. Confirm the old writer stopped and review unresolved actions before continuing.',
    },
    handoff, manifest, artifacts, excludedArtifacts,
  };
  // The budget includes all JSON framing, escaping, metadata and the final newline; never truncate.
  const requiredBytes = unsupported.length ? null : Buffer.byteLength(serializeContext(result), 'utf8');
  const preview = {
    emitted: false, checkpointId: manifest.id, taskId: manifest.taskId,
    readiness: manifest.readiness, processQuiescence: manifest.processQuiescence,
    selectedFiles: manifest.capture.files.filter(f => !selected || selected.has(`${f.area}/${f.path}`))
      .map(f => ({ path: `${f.area}/${f.path}`, bytes: f.size })),
    excludedArtifacts, unsupported, requiredBytes, maxBytes,
    withinBudget: requiredBytes !== null && requiredBytes <= maxBytes,
    warning: 'Confirmation prints task text, ALL project memories and metadata, local paths, and selected file bodies. File selection is not a redacted export. No provider is contacted. Preview itself includes file names.',
  };
  if (!confirm) return preview;
  requireThat(!unsupported.length, 'CONTEXT_NOT_TEXT', 'Selected artifacts cannot be represented losslessly as UTF-8 text; select text files explicitly', { unsupported });
  requireThat(requiredBytes <= maxBytes, 'CONTEXT_TOO_LARGE', 'Context exceeds the byte budget; select fewer files or explicitly increase the budget. Nothing was truncated.', { requiredBytes, maxBytes });
  return result;
}

// Avoid PowerShell 5.1's UTF-16 redirection default. Only create a new local file on confirmation.
export async function contextToFile(bundle, output, options = {}) {
  const directory = await rootOf(bundle), target = path.resolve(output);
  const relative = path.relative(normalized(directory), normalized(target));
  requireThat(relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative),
    'PATH_NOT_ALLOWED', 'Context output must be outside the immutable bundle');
  const parent = await rootOf(path.dirname(target));
  requireThat(normalized(path.join(parent, path.basename(target))) === normalized(target),
    'PATH_NOT_ALLOWED', 'Output parent must not be a link/alias');
  const destination = await safePath(parent, path.basename(target), { missing: true });
  const result = await readContext(directory, options);
  if (!options.confirm) return { ...result, destination, written: false };
  const serialized = serializeContext(result);
  await durableNew(destination, serialized); // wx: never overwrite an existing file
  return { written: true, destination, bytes: Buffer.byteLength(serialized), checkpointId: result.manifest.id,
    readiness: result.manifest.readiness, processQuiescence: result.safety.processQuiescence, providerContacted: false };
}
