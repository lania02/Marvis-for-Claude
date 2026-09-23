#!/usr/bin/env node
// Offline V0 only. Does not import the production HTTP server or start an agent.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeProject, projectStore } from './server/hub/projects.mjs';
import { createCheckpoint, exportCheckpoint, verifyBundle } from './server/hub/checkpoints.mjs';
import { recoverLock } from './server/hub/store.mjs';
import { renderProjections } from './server/hub/projections.mjs';
import { safePath, rootOf } from './server/hub/workspace.mjs';
import { uuid, requireThat, id, text } from './server/hub/core.mjs';

const HELP = `Agent Hub — offline V0 (no provider calls, no automatic switching)
  node hub.mjs init --project PATH                     Preview initialization
  node hub.mjs init --project PATH --apply             Create local project records
  node hub.mjs task --project PATH --goal TEXT --acceptance TEXT [--constraints TEXT]
  node hub.mjs progress --project PATH --task UUID --revision N --summary TEXT --next TEXT
  node hub.mjs memory --project PATH --claim TEXT --source TEXT
  node hub.mjs memory-revise --project PATH --memory UUID --revision N --claim TEXT --source TEXT
  node hub.mjs render --project PATH                    Generate MD views; reject manual-edit conflicts
  node hub.mjs status --project PATH
  node hub.mjs checkpoint --project PATH --task UUID
  node hub.mjs export --project PATH --checkpoint UUID --out NEW_DIRECTORY
    Add --confirm-share after reviewing the preview to write the bundle.
  node hub.mjs verify --bundle DIRECTORY
  node hub.mjs recover-lock --project PATH --nonce UUID --confirm-owner-stopped

Arguments are separate shell arguments; quote paths and text with spaces.
No existing AGENTS.md, CLAUDE.md or source files will be changed.
Incomplete bundles remain marked incomplete; verifying hashes does not certify model understanding or safety.
`;

const FLAGS = new Set(['project','apply','goal','acceptance','constraints','task','revision','summary','next','claim','source','memory','checkpoint','out','confirm-share','bundle','nonce','confirm-owner-stopped']);
const BOOLEANS = new Set(['apply','confirm-share','confirm-owner-stopped']);
const COMMAND_FLAGS = {
  init: ['project','apply'], task: ['project','goal','acceptance','constraints'],
  progress: ['project','task','revision','summary','next'], memory: ['project','claim','source'],
  'memory-revise': ['project','memory','revision','claim','source'],
  render: ['project'], status: ['project'], checkpoint: ['project','task'],
  export: ['project','checkpoint','out','confirm-share'], verify: ['bundle'],
  'recover-lock': ['project','nonce','confirm-owner-stopped'],
};
function parse(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const key = args[i].replace(/^--/, '');
    requireThat(args[i].startsWith('--') && FLAGS.has(key) && !Object.hasOwn(options, key), 'INVALID_ARGUMENT', `Unknown or duplicate option: ${args[i]}`);
    if (BOOLEANS.has(key)) options[key] = true;
    else { requireThat(args[i+1] !== undefined && !args[i+1].startsWith('--'), 'INVALID_ARGUMENT', `Missing value for --${key}`); options[key] = args[++i]; }
  }
  return options;
}
export async function main(args) {
  const [command, ...rest] = args;
  if (!command || ['help','--help','-h'].includes(command)) return HELP;
  requireThat(['init','task','progress','memory','memory-revise','render','status','checkpoint','export','verify','recover-lock'].includes(command), 'INVALID_ARGUMENT', 'Unknown command');
  const o = parse(rest);
  for (const flag of Object.keys(o)) requireThat(COMMAND_FLAGS[command].includes(flag),
    'INVALID_ARGUMENT', `--${flag} is not valid for ${command}`);
  if (command === 'verify') {
    const result = await verifyBundle(text(o.bundle, 'bundle'));
    return { verified: true, checkpointId: result.manifest.id, fileCount: result.fileCount,
      readiness: result.manifest.readiness, processQuiescence: result.manifest.processQuiescence };
  }
  const inputRoot = text(o.project, 'project');
  if (command === 'init') return initializeProject(inputRoot, !!o.apply);
  if (command === 'recover-lock') {
    requireThat(o['confirm-owner-stopped'], 'CONFIRMATION_REQUIRED', 'Explicit confirmation required');
    const root = await rootOf(inputRoot);
    await recoverLock(await safePath(root, '.agent-hub/local'), id(o.nonce));
    return { recovered: true, note: 'Preserved old lock record; no process killed' };
  }
  const { root, store } = await projectStore(inputRoot);
  try {
    const state = store.snapshot();
    if (command === 'status') return { journal: store.info(), state };
    if (command === 'render') return await renderProjections(root, store);
    if (command === 'checkpoint') return await createCheckpoint(root, store, id(o.task));
    if (command === 'export') return await exportCheckpoint(root, store, id(o.checkpoint), text(o.out, 'out'), !!o['confirm-share']);
    const now = new Date().toISOString();
    let event;
    if (command === 'task') event = { type: 'task.created', at: now, data: { id: uuid(), goal: text(o.goal,'goal'), acceptance: text(o.acceptance,'acceptance'), constraints: o.constraints || '' } };
    if (command === 'progress') {
      requireThat(/^\d+$/.test(o.revision || ''), 'INVALID_ARGUMENT', '--revision must be a nonnegative integer');
      event = { type: 'task.progress', at: now, data: { taskId: id(o.task), expectedRevision: Number(o.revision), summary: text(o.summary,'summary'), next: text(o.next,'next') } };
    }
    if (command === 'memory') event = { type: 'memory.proposed', at: now, data: { id: uuid(), claim: text(o.claim,'claim'), source: text(o.source,'source') } };
    if (command === 'memory-revise') {
      requireThat(/^\d+$/.test(o.revision || ''), 'INVALID_ARGUMENT', '--revision must be an integer');
      event = { type: 'memory.revised', at: now, data: { id: id(o.memory), expectedRevision: Number(o.revision), claim: text(o.claim,'claim'), source: text(o.source,'source') } };
    }
    const receipt = await store.transact(uuid(), [event]);
    return { seq: receipt.seq, event };
  } finally { await store.close(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(result => console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2)))
    .catch(e => { console.error(JSON.stringify({ code: e.code || 'IO_ERROR', message: e.message, details: e.details || {} })); process.exitCode = 1; });
}
