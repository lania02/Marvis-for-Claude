import fs from 'node:fs/promises';
import path from 'node:path';
import { durableNew } from './store.mjs';
import { safePath } from './workspace.mjs';
import { sha256, uuid, requireThat } from './core.mjs';
import { markdownUtf8 } from './encoding.mjs';

async function maybeRead(file) {
  try { return await fs.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
async function replace(root, rel, content) {
  const target = await safePath(root, rel, { missing: true });
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = target + '.tmp-' + uuid();
  await durableNew(temp, content);
  // On Windows a busy destination can reject rename. Retain both copies; never delete the destination first.
  await fs.rename(temp, target);
}

export async function renderProjections(root, store) {
  const s = store.snapshot();
  const generated = new Map();
  generated.set('.agent-hub/DECISIONS.md', '# Proposed decisions / memory\n\nGenerated from the Hub journal. These claims are unverified. Use the CLI to revise; manual edits are never overwritten automatically.\n\n' +
    Object.values(s.memories).map(m => `- ${m.id}, revision ${m.revision}: ${JSON.stringify(m.claim)}\n  Source: ${JSON.stringify(m.source)}; ${m.status}/${m.evidenceStatus}`).join('\n') + '\n');
  generated.set('.agent-hub/HANDOFF.md', '# Task handoff index\n\nGenerated view only; use a verified checkpoint bundle for transfer.\n\n' +
    Object.values(s.tasks).map(t => `- [${t.id}](tasks/${t.id}.md) — revision ${t.revision}, ${t.status}`).join('\n') + '\n');
  for (const t of Object.values(s.tasks)) generated.set(`.agent-hub/tasks/${t.id}.md`,
    `# Task ${t.id}\n\nRevision: ${t.revision}\nStatus: ${t.status}\n\n## Goal\n\n${t.goal}\n\n## Constraints\n\n${t.constraints}\n\n## Acceptance\n\n${t.acceptance}\n\n## Reported progress (not verified)\n\n` +
    t.progress.map(p => `- ${JSON.stringify(p.summary)}\n  Next: ${JSON.stringify(p.next)}`).join('\n') + '\n');
  const ledgerPath = await safePath(root, '.agent-hub/local/projections.json', { missing: true });
  const rawLedger = await maybeRead(ledgerPath);
  const ledger = rawLedger ? JSON.parse(rawLedger) : { version: 1, hashes: {} };
  requireThat(ledger.version === 1, 'PROJECTION_CONFLICT', 'Unknown projection ledger');
  const before = new Map();
  // Preflight every file before modifying any. Both edited and deleted views are treated as user changes.
  for (const [rel] of generated) {
    const existing = await maybeRead(await safePath(root, rel, { missing: true }));
    const expected = ledger.hashes[rel];
    requireThat(expected ? existing !== null && sha256(existing) === expected : existing === null,
      'PROJECTION_CONFLICT', `View was modified or is user-owned; preserved: ${rel}`, { path: rel });
    before.set(rel, existing);
  }
  const nextLedger = { version: 1, seq: store.info().seq, hashes: {} };
  for (const [rel, rawContent] of generated) {
    const content = markdownUtf8(rawContent);
    requireThat(await maybeRead(await safePath(root, rel, { missing: true })) === before.get(rel),
      'PROJECTION_CONFLICT', `View changed during rendering: ${rel}`);
    if (before.get(rel) !== content) await replace(root, rel, content);
    nextLedger.hashes[rel] = sha256(content);
  }
  await replace(root, '.agent-hub/local/projections.json', JSON.stringify(nextLedger, null, 2) + '\n');
  return { generated: [...generated.keys()], seq: nextLedger.seq };
}
