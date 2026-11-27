// Audit-only probes: synthetic data, no providers, no server startup or process control.
// Run from the project root: node docs/audits/2026-10-28/reproduce.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../../../server/mission/store.mjs';
import { createPersistence } from '../../../server/mission/persist.mjs';
import { createCodexAdapter } from '../../../server/mission/providers/codex.mjs';
import { createClaudeAdapter } from '../../../server/mission/providers/claude.mjs';
import { createGeminiAdapter } from '../../../server/mission/providers/gemini.mjs';
import { makeEvent } from '../../../server/mission/core.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-viz-audit-'));
const results = {};
const at = Date.now();
const iso = (offset = 0) => new Date(at + offset).toISOString();
const send = (store, provider, id, type, data = {}, offset = 0) =>
  store.emit(makeEvent(provider, `${provider}:${id}`, type, data, iso(offset)));
try {
  const persist = createPersistence({ dir: path.join(root, 'snapshot') });
  const s = createStore({ persist });
  for (let i = 0; i < 50; i++) send(s, 'claude', `s${i}`, 'session.upsert', { nativeId: `s${i}` });
  send(s, 'claude', 's0', 'turn.started');
  send(s, 'claude', 's0', 'tool.started', { id: 't', name: 'Read' });
  send(s, 'claude', 's0', 'subagent.started', { id: 'child' });
  if (!persist.saveSnapshot(s.snapshot())) throw new Error(`Snapshot did not save: ${persist.info().writeError}`);
  const restored = createStore();
  const loaded = persist.load();
  const receipt = restored.hydrate(loaded);
  results.snapshot = {
    beforeSessions: s.size, afterSessions: restored.size,
    beforeTools: s.get('claude:s0').tools.length, afterTools: restored.get('claude:s0')?.tools.length,
    beforeSubagents: s.get('claude:s0').subagents.length, afterSubagents: restored.get('claude:s0')?.subagents.length,
    beforeTurnActive: s.get('claude:s0').turnActive, afterTurnActive: restored.get('claude:s0')?.turnActive,
    receipt,
  };

  const codexRoot = path.join(root, 'rollouts');
  fs.mkdirSync(codexRoot);
  const lines = [
    { type: 'session_meta', timestamp: iso(), payload: { id: 'audit', cwd: root, originator: 'Codex Desktop' } },
    { type: 'event_msg', timestamp: iso(1), payload: { type: 'task_started', turn_id: 'turn-1' } },
    { type: 'response_item', timestamp: iso(2), payload: { type: 'function_call', name: 'read_file', call_id: 'c1', arguments: '{}' } },
    { type: 'response_item', timestamp: iso(3), payload: { type: 'function_call_output', call_id: 'c1', output: 'ok' } },
    { type: 'event_msg', timestamp: iso(4), payload: { type: 'task_complete' } },
  ];
  fs.writeFileSync(path.join(codexRoot, 'rollout-audit.jsonl'), lines.map(JSON.stringify).join('\n') + '\n');
  const p2 = createPersistence({ dir: path.join(root, 'restart') });
  const a = createStore({ persist: p2 });
  createCodexAdapter({ emit: a.emit, root: codexRoot }).scanOnce();
  if (!p2.saveSnapshot(a.snapshot())) throw new Error(`Snapshot did not save: ${p2.info().writeError}`);
  const b = createStore({ persist: p2 });
  b.hydrate(p2.load());
  createCodexAdapter({ emit: b.emit, root: codexRoot }).scanOnce();
  results.codexRestart = { before: a.get('codex:audit').metrics, after: b.get('codex:audit').metrics };

  const c = createStore();
  send(c, 'codex', 'resume', 'session.upsert', { presence: 'online' });
  c.tick(at + 16 * 60_000);
  send(c, 'codex', 'resume', 'turn.started', {}, 16 * 60_000 + 1);
  send(c, 'codex', 'resume', 'tool.started', { id: 'new', name: 'exec' }, 16 * 60_000 + 2);
  results.resumeAfterIdle = { presence: c.get('codex:resume').presence, phase: c.get('codex:resume').phase, stale: c.get('codex:resume').provenance.stale, running: c.snapshot().stats.running };

  const d = createStore();
  send(d, 'codex', 'abort', 'turn.started');
  send(d, 'codex', 'abort', 'tool.started', { id: 'aborted-tool', name: 'Read' });
  send(d, 'codex', 'abort', 'turn.finished', { reason: 'aborted' }, 1000);
  d.tick(at + 100_000);
  results.abortedTool = { phase: d.get('codex:abort').phase, toolStatus: d.get('codex:abort').tools[0].status, attention: d.get('codex:abort').attention?.kind };

  const e = createStore();
  const claude = createClaudeAdapter({ emit: e.emit });
  for (const event of [
    { hook_event_name: 'SessionStart' },
    { hook_event_name: 'UserPromptSubmit', prompt: 'audit fixture' },
    { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Approval required' },
    { hook_event_name: 'PreToolUse', tool_use_id: 'allowed', tool_name: 'Bash', tool_input: { command: 'echo fixture' } },
    { hook_event_name: 'PostToolUse', tool_use_id: 'allowed', tool_name: 'Bash', tool_response: 'fixture' },
  ]) claude.handle({ session_id: 'terminal', timestamp: iso(), ...event });
  results.terminalApprovalAfterToolCompleted = { phase: e.get('claude:terminal').phase, toolStatus: e.get('claude:terminal').tools[0].status, attention: e.get('claude:terminal').attention?.kind };

  const g = createStore();
  const gemini = createGeminiAdapter({ emit: g.emit, probeFn: async () => ({ installed: true, running: 3, visible: 1, version: 'fixture', error: null }) });
  await gemini.refresh();
  g.tick(Date.now() + 61_000);
  await gemini.refresh();
  results.geminiUnchangedProbe = { probeReportsRunning: gemini.result.running, presence: g.get('gemini:app').presence, adapterStatus: (await gemini.probe()).status };
  gemini.stop();

  console.log(JSON.stringify(results, null, 2));
} finally {
  const verifiedRoot = fs.realpathSync(root);
  const temp = fs.realpathSync(os.tmpdir());
  if (path.dirname(verifiedRoot) !== temp || !path.basename(verifiedRoot).startsWith('cc-viz-audit-')) throw new Error('Unexpected cleanup target');
  fs.rmSync(verifiedRoot, { recursive: true, force: true });
}
