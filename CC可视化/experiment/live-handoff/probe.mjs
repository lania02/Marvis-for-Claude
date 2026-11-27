// Explicitly authorized, synthetic-fixture probes only. Not a production adapter.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { classifyProbeFailure } from '../../server/providers/failures.mjs';
import { snapshotFixture } from './snapshot.mjs';

const exec = promisify(execFile);
export function subscriptionEnv(source) {
  const env = { ...source };
  // Remove process-local paid/custom-provider overrides; never read their values or change saved auth.
  for (const key of Object.keys(env)) {
    if (/^(ANTHROPIC_|OPENAI_|CODEX_API_KEY$|CODEX_ACCESS_TOKEN$|CLAUDE_CODE_OAUTH_TOKEN$|CLAUDE_CODE_USE_|CLAUDECODE$)/i.test(key)) delete env[key];
  }
  env.DISABLE_AUTOUPDATER = '1';
  env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = '4000';
  return env;
}
export function redact(s) {
  return s.replace(/\b(?:sk|ghp|github_pat)[-_][A-Za-z0-9_-]{12,}/g, '[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL]');
}
export function summarizeEvents(provider, events) {
  let nativeId = null, model = null, finalText = '', usage = null, success = false;
  const tools = [], protocol = [];
  for (const e of events) {
    if (provider === 'claude') {
      if (e.session_id) nativeId = e.session_id;
      if (e.type === 'system' && e.subtype === 'init') { model = e.model; tools.push(...(e.tools || [])); }
      if (e.type === 'result') { finalText = e.result || ''; usage = e.usage || null; success = e.subtype === 'success' && !e.is_error; }
      if (e.type === 'assistant') for (const c of e.message?.content || []) {
        if (c.type === 'tool_use') tools.push(c.name);
      }
      // Don't persist thinking blocks or raw provider initialization/account metadata.
      protocol.push({ type: e.type, subtype: e.subtype || null, eventType: e.event?.type || null, isError: e.is_error ?? null });
    } else {
      if (e.type === 'thread.started') nativeId = e.thread_id;
      if (e.type === 'item.completed' && e.item?.type === 'agent_message') finalText = e.item.text || '';
      if (e.item?.type === 'command_execution') tools.push('command_execution');
      if (e.type === 'turn.completed') { success = true; usage = e.usage || null; }
      if (e.type === 'turn.failed' || e.type === 'error') success = false;
      protocol.push({ type: e.type, itemType: e.item?.type || null,
        command: e.item?.type === 'command_execution' ? redact(e.item.command || '') : null,
        commandStatus: e.item?.type === 'command_execution' ? e.item.status || null : null,
        commandExitCode: e.item?.type === 'command_execution' ? e.item.exit_code ?? null : null,
        commandOutput: e.item?.type === 'command_execution' ? redact((e.item.aggregated_output || '').slice(0,16000)) : null,
        message: e.error?.message ? redact(e.error.message) : null });
    }
  }
  return { nativeId, model, finalText: redact(finalText), usage, success, tools: [...new Set(tools)], protocol };
}
export async function runProbe({ provider, executable, root, promptFile, confirmLive, contextOnly = false, timeoutMs = 120000 }) {
  if (!confirmLive) throw new Error('Real calls require --confirm-live and user authorization');
  if (!['claude','codex'].includes(provider)) throw new Error('Unknown provider');
  root = await fs.realpath(root);
  const temp = await fs.realpath(os.tmpdir());
  const rel = path.relative(temp, root);
  if (rel.startsWith('..') || path.isAbsolute(rel) || !path.basename(root).startsWith('cc-hub-live-')) throw new Error('Use a dedicated cc-hub-live-* temporary fixture');
  const project = path.join(root, 'project');
  if ((await fs.lstat(project)).isSymbolicLink() || await fs.realpath(project) !== project) throw new Error('Project must not be a link or path alias');
  const marker = JSON.parse(await fs.readFile(path.join(project, 'fixture.json'), 'utf8'));
  if (marker.purpose !== 'synthetic-cross-agent-handoff-v1') throw new Error('Fixture identity mismatch');
  const promptPath = await fs.realpath(path.join(root, promptFile));
  if (path.dirname(promptPath) !== root) throw new Error('Prompt must be directly inside the fixture directory');
  const prompt = await fs.readFile(promptPath, 'utf8');
  if (Buffer.byteLength(prompt) > 64000) throw new Error('Probe prompt too large');
  const env = subscriptionEnv(process.env);
  const auth = await exec(executable, provider === 'claude' ? ['auth','status','--json'] : ['login','status'],
    { cwd: project, env, windowsHide: true, timeout: 15000, maxBuffer: 64000 });
  let authMethod;
  if (provider === 'claude') {
    const a = JSON.parse(auth.stdout);
    if (!a.loggedIn || a.authMethod !== 'claude.ai' || a.apiProvider !== 'firstParty') throw new Error('Claude subscription authentication not confirmed');
    authMethod = 'claude.ai';
  } else {
    if (!/Logged in using ChatGPT/.test(auth.stdout + auth.stderr)) throw new Error('Codex ChatGPT authentication not confirmed');
    authMethod = 'chatgpt';
  }
  const args = provider === 'claude' ? [
    '--safe-mode','--print','--output-format','stream-json','--verbose','--include-partial-messages',
    '--no-session-persistence','--tools','','--permission-mode','dontAsk','--disable-slash-commands','--no-chrome','--effort','low',
  ] : [
    'exec','--json','--ephemeral','--ignore-user-config','--ignore-rules','--sandbox','read-only',
    '--skip-git-repo-check','--color','never','-c','approval_policy="never"','-c','model_reasoning_effort="low"',
    '--disable','plugins','--disable','apps','--disable','hooks','--disable','multi_agent',
    '--disable','computer_use','--disable','browser_use','--disable','browser_use_external',
    '--disable','image_generation','--disable','memories','--disable','unbounded_connection_retries','-',
  ];
  if (contextOnly && provider === 'codex') args.splice(args.length-1,0,'--disable','shell_tool','--disable','unified_exec','--disable','code_mode_host');
  // --ignore-user-config also drops [windows] sandbox; without it read-only policy cannot be enforced and every command is
  // "blocked by policy" (A/B verified 2026-09-23). Re-add only the sandbox choice, not the rest of the user config.
  const windowsSandbox = provider === 'codex' && process.platform === 'win32' ? 'elevated' : null;
  if (windowsSandbox) args.splice(args.length-1,0,'-c',`windows.sandbox="${windowsSandbox}"`);
  const out = path.join(root, `${provider}-${randomUUID()}`); await fs.mkdir(out);
  const fixtureBefore = await snapshotFixture(root);
  const startedAt = new Date().toISOString();
  const result = await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd: project, env, windowsHide: true, stdio: ['pipe','pipe','pipe'] });
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    let stdout = '', stderr = '', timedOut = false, tooLarge = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', bytes => {
      if (Buffer.byteLength(stdout) + Buffer.byteLength(bytes) > 4 * 1024 * 1024) { tooLarge = true; child.kill(); return; }
      stdout += bytes;
    });
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-16000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.stdin.on('error', () => {});
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      const lines = stdout.trim().split('\n').filter(Boolean), events = []; let parseErrors = 0;
      for (const line of lines) { try { events.push(JSON.parse(line)); } catch { parseErrors++; } }
      resolve({ provider, authMethod, startedAt, closedAt: new Date().toISOString(), childPid: child.pid,
        exitCode, signal, timedOut, tooLarge, parseErrors, ...summarizeEvents(provider, events), stderr: redact(stderr) });
    });
    child.stdin.end(prompt);
  });
  result.failure = classifyProbeFailure(result);
  result.fixtureBefore = fixtureBefore;
  try {
    result.fixtureAfter = await snapshotFixture(root);
    result.fixtureUnchanged = result.fixtureBefore.sha256 === result.fixtureAfter.sha256;
  } catch (error) {
    result.fixtureAfter = null; result.fixtureUnchanged = false; result.fixtureSnapshotError = redact(error.message);
  }
  if (!result.fixtureUnchanged) result.failure = { kind: 'fixture_changed', action: 'review_required' };
  result.toolPolicyBlocked = /exec_command failed[\s\S]*blocked by policy/i.test(result.stderr);
  result.toolEventCoverage = 'partial; tools lists emitted JSONL events, not all attempted calls';
  result.contextOnly = contextOnly;
  result.windowsSandbox = windowsSandbox;
  // Generated probe evidence only; this runner never writes any model-produced source file.
  await fs.writeFile(path.join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  await fs.writeFile(path.join(out, 'answer.txt'), result.finalText, { flag: 'wx' });
  const { finalText, protocol, stderr, fixtureBefore: before, fixtureAfter: after, ...summary } = result;
  return { ...summary, eventCount: protocol.length, stderrPreview: stderr.slice(-1600), directory: out,
    fixtureHashes: { before: before.sha256, after: after?.sha256 ?? null },
    responseReceived: !result.failure && result.exitCode === 0 && result.success && !result.timedOut && !result.tooLarge && !result.parseErrors && !!result.nativeId,
    taskVerified: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const o = {};
  for (let i = 2; i < process.argv.length; i++) {
    const key = process.argv[i];
    if (key === '--confirm-live') o.confirmLive = true;
    else if (key === '--context-only') o.contextOnly = true;
    else if (['--provider','--executable','--root','--prompt'].includes(key)) o[key.slice(2)] = process.argv[++i];
    else if (key === '--timeout-ms') o.timeoutMs = Number(process.argv[++i]);
    else throw new Error(`Unknown argument: ${key}`);
  }
  runProbe({ ...o, promptFile: o.prompt }).then(result => { console.log(JSON.stringify(result, null, 2)); if (!result.responseReceived || result.toolPolicyBlocked) process.exitCode = 1; })
    .catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
}
