// Internal, Windows-only observation boundary. Does not grant filesystem or native-agent permissions.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { HubError, requireThat, id, uuid, canonical, sha256 } from '../hub/schema.mjs';
import { observeWorkspace } from '../hub/workspaces.mjs';

const hostScript = fileURLToPath(new URL('./windows/job-host.ps1', import.meta.url));
const knownReceipts = new WeakMap();
export function runtimeEnvironment(source = process.env) {
  const allowed = /^(SystemRoot|WINDIR|PATH|PATHEXT|TEMP|TMP|COMSPEC|SystemDrive)$/i;
  return Object.fromEntries(Object.entries(source).filter(([key]) => allowed.test(key)));
}
export function validateBinding(binding) {
  for (const key of ['workspaceId','runId','instanceId']) id(binding?.[key]);
  requireThat(Number.isSafeInteger(binding.leaseEpoch) && binding.leaseEpoch >= 0, 'INVALID_INPUT', 'Nonnegative epoch required');
  return { workspaceId: binding.workspaceId, runId: binding.runId, instanceId: binding.instanceId, leaseEpoch: binding.leaseEpoch };
}
// Only same-controller receipts from a still-owned handle qualify for local attachment; JSON is not authority.
export function assertOwnedReceipt(receipt, binding) {
  const owner = knownReceipts.get(receipt);
  requireThat(owner?.live() && owner.binding === canonical(validateBinding(binding)), 'RUNTIME_OWNERSHIP_LOST', 'Receipt is copied, foreign, stale-owner or not from this controller');
  requireThat(receipt.outcome === 'stopped' && receipt.activeProcesses === 0 && receipt.rootExited && receipt.memberPids.length === 0,
    'NATIVE_RUN_UNCERTAIN', 'Owned job has not been observed empty');
  return true;
}

export async function launchOwnedProcess({ executable, args = [], cwd, binding, confirmLaunch = false, startupTimeoutMs = 20000 }) {
  requireThat(confirmLaunch === true, 'CONFIRMATION_REQUIRED', 'Explicit scoped launch confirmation required');
  requireThat(process.platform === 'win32', 'RUNTIME_UNSUPPORTED', 'Only Windows Job Objects are implemented');
  const bound = validateBinding(binding);
  requireThat(Array.isArray(args) && args.length <= 100 && args.every(a => typeof a === 'string' && !a.includes('\0')) &&
    Buffer.byteLength(JSON.stringify(args)) <= 16000, 'INVALID_INPUT', 'Expected bounded literal arguments');
  args = [...args]; // Caller mutation cannot change later command fingerprints.
  requireThat(Number.isSafeInteger(startupTimeoutMs) && startupTimeoutMs >= 1000 && startupTimeoutMs <= 30000, 'INVALID_INPUT', 'Invalid startup timeout');
  requireThat(typeof executable === 'string' && path.isAbsolute(executable), 'INVALID_INPUT', 'Absolute executable path required; no PATH or shell resolution');
  const exe = await fs.realpath(executable);
  requireThat(exe.toLowerCase().endsWith('.exe') && (await fs.stat(exe)).isFile(), 'INVALID_INPUT', 'Expected a native .exe, not a script or shell expression');
  const workspace = await observeWorkspace(cwd);
  const executableSha256 = sha256(await fs.readFile(exe));
  const launchId = uuid(), protocol = [], pending = new Map();
  const powershell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child = spawn(powershell, ['-NoProfile','-NonInteractive','-File',hostScript], {
    cwd: workspace.identity.canonicalPath, env: runtimeEnvironment(), windowsHide: true, stdio: ['pipe','pipe','pipe'],
  });
  let live = true, buffer = '', total = 0, stderr = '', rootIdentity = null, disposed = false;
  const owner = { live: () => live && !disposed, binding: canonical(bound) };
  const closed = new Promise(resolve => child.once('close', (code, signal) => { live = false; resolve({ code, signal }); }));
  function fail(error) {
    live = false;
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(error); }
    pending.clear();
  }
  child.on('error', e => fail(new HubError('RUNTIME_START_FAILED', e.code || 'Supervisor could not start')));
  child.on('close', () => fail(new HubError('RUNTIME_OWNERSHIP_LOST', 'Supervisor closed; no stopped claim can be inferred', { diagnostic: stderr.slice(-2000) })));
  child.stdin.on('error', () => fail(new HubError('RUNTIME_OWNERSHIP_LOST', 'Supervisor input closed')));
  child.stderr.setEncoding('utf8'); child.stderr.on('data', s => { stderr = (stderr + s).slice(-4000); });
  function pendingResponse(requestId, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new HubError('RUNTIME_TIMEOUT', 'Supervisor response timed out; stop status remains unknown');
        fail(error); child.kill(); // exact owned supervisor; job closes on handle loss
      }, ms);
      pending.set(requestId, { resolve, reject, timer });
    });
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', data => {
    total += Buffer.byteLength(data); buffer += data;
    try {
      requireThat(total <= 256000 && buffer.length <= 64000, 'RUNTIME_PROTOCOL', 'Supervisor output limit');
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0,index).trim(); buffer = buffer.slice(index+1); if (!line) continue;
        const message = JSON.parse(line), entry = pending.get(message.id);
        requireThat(message.version === 1 && message.launchId === launchId && entry, 'RUNTIME_PROTOCOL', 'Unexpected supervisor response');
        pending.delete(message.id); clearTimeout(entry.timer);
        if (message.kind === 'error') { entry.reject(new HubError('RUNTIME_HOST_FAILED', String(message.error).slice(0,500))); continue; }
        if (!['ready','observation'].includes(message.kind)) { entry.reject(new HubError('RUNTIME_PROTOCOL','Unexpected response kind')); continue; }
        entry.resolve(message.snapshot);
      }
    } catch (e) { fail(new HubError('RUNTIME_PROTOCOL', e.message)); child.kill(); }
  });
  function receipt(raw, action) {
    requireThat(raw && Number.isSafeInteger(raw.RootPid) && raw.RootPid > 0 && /^\d+$/.test(raw.CreationTimeFileTime) &&
      typeof raw.RootExited === 'boolean' && Number.isSafeInteger(raw.ActiveProcesses) && raw.ActiveProcesses >= 0 &&
      Number.isSafeInteger(raw.TotalProcesses) && raw.TotalProcesses >= 1 && Number.isSafeInteger(raw.RootExitCode) &&
      Array.isArray(raw.MemberPids) && raw.MemberPids.length <= 4096 && raw.MemberPids.every(p => Number.isSafeInteger(p) && p > 0) &&
      typeof raw.Executable === 'string' && raw.Executable.toLowerCase() === exe.toLowerCase(), 'RUNTIME_PROTOCOL', 'Invalid OS identity/accounting response');
    const identity = { pid: raw.RootPid, creationTimeFileTime: raw.CreationTimeFileTime, executable: raw.Executable };
    requireThat(!rootIdentity || canonical(rootIdentity) === canonical(identity), 'RUN_IDENTITY_MISMATCH', 'Owned process identity changed'); rootIdentity ||= identity;
    const record = Object.freeze({ version:1, id:uuid(), launchId, ...bound, at:new Date().toISOString(),
      evidenceClass:'windows-job-observed', scope:'owned-job', action, outcome:raw.ActiveProcesses === 0 && raw.RootExited && raw.MemberPids.length === 0 ? 'stopped' : 'running',
      rootPid:raw.RootPid, creationTimeFileTime:raw.CreationTimeFileTime, executable:exe, executableSha256, executableHashSource:'pre-launch-file',
      workspaceFingerprint:workspace.fingerprint, commandSha256:sha256(canonical([exe,...args])), rootExited:raw.RootExited,
      activeProcesses:raw.ActiveProcesses, totalProcesses:raw.TotalProcesses, memberPids:Object.freeze([...raw.MemberPids]), rootExitCode:raw.RootExited ? raw.RootExitCode : null,
      containment:'job-before-resume; no-breakaway; kill-on-close; inherited-handles=NUL-only', nativeExecutionAllowed:false,
      limitation:'Owned job only; external brokers/services and pre-existing processes are not covered. Not a filesystem/network sandbox.' });
    knownReceipts.set(record, owner); protocol.push(record); return record;
  }
  async function request(action) {
    requireThat(live && !disposed, 'RUNTIME_OWNERSHIP_LOST', 'Supervisor no longer owned');
    requireThat(pending.size === 0, 'RUNTIME_BUSY', 'One observation/control request at a time');
    const requestId = uuid(), response = pendingResponse(requestId,10000);
    child.stdin.write(JSON.stringify({launchId,id:requestId,action})+'\n');
    try { return receipt(await response, action); }
    catch (e) { fail(e); child.stdin.end(); throw e; }
  }
  async function dispose() {
    if (!disposed) { disposed = true; child.stdin.end(); }
    const timer = setTimeout(() => child.kill(), 5000);
    try { await closed; } finally { clearTimeout(timer); }
    return { outcome:'unknown', reason:'Owner handle closed; use observations obtained before closure, never infer a verified stop from disposal.' };
  }
  try {
    const ready = pendingResponse('startup',startupTimeoutMs);
    child.stdin.write(JSON.stringify({version:1,launchId,executable:exe,args,cwd:workspace.identity.canonicalPath})+'\n');
    const initial = receipt(await ready,'launch');
    return Object.freeze({ launchId, binding: Object.freeze(bound), initial, observe:()=>request('observe'),
      stop:({confirmStop=false}={})=> { requireThat(confirmStop === true,'CONFIRMATION_REQUIRED','Stop only this owned job after scoped confirmation'); return request('stop'); },
      dispose, observations:()=>structuredClone(protocol), isOwned:()=>live && !disposed });
  } catch (e) { await dispose(); throw e; }
}
