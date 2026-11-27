// Durable, offline control contracts. Synthetic authority NEVER authorizes a native process.
import path from 'node:path';
import { id, text, revision, requireThat, canonical, sha256 } from './schema.mjs';

export const HANDOFF_STAGES = ['requested', 'draining', 'snapshotting', 'review_required', 'preflighting',
  'bootstrapping', 'verifying', 'ready_to_activate', 'active'];
const keyPath = p => process.platform === 'win32' ? p.toLowerCase() : p;
const checkHash = h => requireThat(typeof h === 'string' && /^[a-f0-9]{64}$/.test(h), 'INVALID_INPUT', 'Expected SHA-256');
function timestamp(value) {
  requireThat(typeof value === 'string' && Number.isFinite(Date.parse(value)), 'INVALID_INPUT', 'Explicit timestamp required');
  return Date.parse(value);
}
function workspace(state, workspaceId) {
  const w = state.workspaces[id(workspaceId)];
  requireThat(w, 'WORKSPACE_NOT_FOUND', 'Workspace must be explicitly registered'); return w;
}
function run(state, runId) {
  const r = state.runs[id(runId)];
  requireThat(r?.workspaceId, 'RUN_NOT_BOUND', 'Expected a workspace-bound run'); return r;
}
function simulation(r) {
  requireThat(r.mode === 'simulation' && r.provider === 'fake', 'NATIVE_EXECUTION_UNAVAILABLE', 'Only offline fake runs may acquire simulated authority');
}
function leaseFor(state, r, epoch) {
  const l = state.leases[r.workspaceId];
  requireThat(l?.active && l.runId === r.id && l.epoch === epoch && l.authority === 'simulation-only',
    'LEASE_CONFLICT', 'Writer owner/epoch/authority mismatch'); return l;
}
export function unresolvedForWorkspace(state, workspaceId) {
  return Object.values(state.operations).filter(o => state.runs[o.runId]?.workspaceId === workspaceId && ['intent', 'unknown'].includes(o.status));
}
function blockers(state, workspaceId) {
  return {
    pendingApprovals: Object.values(state.approvals).filter(a => a.workspaceId === workspaceId && a.status === 'pending').map(a => a.id),
    unresolvedOperations: unresolvedForWorkspace(state, workspaceId).filter(o => o.risk !== 'read').map(o => o.id),
  };
}
function noBlockers(state, workspaceId) {
  const b = blockers(state, workspaceId);
  requireThat(!b.pendingApprovals.length && !b.unresolvedOperations.length, 'HANDOFF_BLOCKED', 'Pending approvals or uncertain side effects require review', b);
}
function stopVerified(state, r) {
  const o = state.stopObservations[r.stopObservationId];
  return r.mode === 'simulation' && r.provider === 'fake' && o?.evidenceClass === 'synthetic' &&
    o.outcome === 'stopped' && o.scope === 'process-tree' && o.instanceId === r.instanceId &&
    o.leaseEpoch === r.leaseEpoch && o.workspaceId === r.workspaceId;
}
function requireStopped(state, r) {
  requireThat(stopVerified(state, r), 'NATIVE_RUN_UNCERTAIN', 'Latest observation must match this instance, epoch and complete synthetic process tree');
}
function noUncertainPriorWriter(state, workspaceId, currentRunId) {
  const uncertain = Object.values(state.runs).filter(r => r.workspaceId === workspaceId && r.id !== currentRunId && r.leaseEpoch > 0 && !stopVerified(state, r));
  requireThat(!uncertain.length, 'NATIVE_RUN_UNCERTAIN', 'A previous writer has no current stop evidence', { runIds: uncertain.map(r => r.id) });
}
// Tokens from this function are only useful to the fake provider. No native writer API exists.
export function assertSimulationWriter(state, runId, epoch) {
  const r = run(state, runId); simulation(r); const l = leaseFor(state, r, epoch);
  const w = workspace(state, r.workspaceId);
  requireThat(l.taskRevision === state.tasks[r.taskId].revision && l.policyRevision === w.policyRevision,
    'WRITER_SCOPE_CHANGED', 'Writer authority is pinned to task and policy revisions');
  requireThat(!w.handoffId && r.status === 'simulation_writing' && !r.stopObservationId,
    'DISPATCH_FROZEN', 'Dispatch is frozen or writer state is uncertain');
  noBlockers(state, w.id);
  noUncertainPriorWriter(state, w.id, r.id);
  return { authority: 'simulation-only', runId, workspaceId: w.id, epoch, nativeExecutionAllowed: false };
}
export function assertOperationAllowed(state, operation) {
  const r = state.runs[operation.runId];
  if (!r?.workspaceId) {
    requireThat(!Object.keys(state.workspaces).length, 'WORKSPACE_MANAGED', 'Unbound legacy runs cannot add operations after workspace registration'); return;
  }
  // Even new read operations from a frozen writer are disallowed; observation/results use separate events.
  assertSimulationWriter(state, r.id, operation.leaseEpoch);
  if (operation.approvalId) assertSimulationApproval(state, operation.approvalId, r.id, operation.leaseEpoch, operation.actionHash, operation.scope);
}
export function assertSimulationApproval(state, approvalId, runId, epoch, actionHash, scope) {
  const a = state.approvals[id(approvalId)], r = run(state, runId), w = workspace(state, r.workspaceId);
  assertSimulationWriter(state, r.id, epoch);
  requireThat(a?.status === 'approved' && a.runId === r.id && a.instanceId === r.instanceId && a.leaseEpoch === epoch &&
    a.actionHash === actionHash && a.scope === scope && a.taskRevision === state.tasks[r.taskId].revision && a.policyRevision === w.policyRevision,
    'APPROVAL_SCOPE_MISMATCH', 'Approval cannot be reused for another action, run, task revision or policy');
  return { approvalId, authority: 'simulation-only', nativeExecutionAllowed: false };
}
function handoff(state, d) {
  const h = state.handoffs[id(d.id)]; revision(h, d.expectedRevision); return h;
}
function pinnedState(state, h) {
  const w = workspace(state, h.workspaceId);
  requireThat(w.handoffId === h.id, 'HANDOFF_CONFLICT', 'Workspace is not reserved by this handoff');
  requireThat(state.tasks[h.taskId].revision === h.taskRevision, 'REVISION_CONFLICT', 'Task changed since handoff request');
  requireThat(w.policyRevision === h.policyRevision, 'POLICY_CHANGED', 'Workspace policy changed');
  leaseFor(state, run(state, h.sourceRunId), h.sourceEpoch);
  return w;
}
function approvalCurrent(h, at) {
  requireThat(h.shareApproval && timestamp(h.shareApproval.expiresAt) > timestamp(at),
    'APPROVAL_EXPIRED', 'Scoped share approval missing or expired');
}
function exactSet(actual, expected) {
  requireThat(Array.isArray(actual) && actual.every(v => typeof v === 'string') && new Set(actual).size === actual.length &&
    canonical([...actual].sort()) === canonical([...expected].sort()), 'ACK_MISMATCH', 'Acknowledged unknown-operation IDs differ');
}
export function handoffStatus(state, handoffId, at = new Date().toISOString()) {
  const h = state.handoffs[id(handoffId)]; requireThat(h, 'HANDOFF_NOT_FOUND', 'Unknown handoff');
  const w = workspace(state, h.workspaceId), reasons = [];
  if (state.tasks[h.taskId].revision !== h.taskRevision) reasons.push('task_revision_changed');
  if (w.policyRevision !== h.policyRevision) reasons.push('policy_revision_changed');
  if (!stopVerified(state, run(state, h.sourceRunId))) reasons.push('source_stop_unverified');
  if (!h.shareApproval || timestamp(h.shareApproval.expiresAt) <= timestamp(at)) reasons.push('share_approval_missing_or_expired');
  const b = blockers(state, h.workspaceId);
  if (b.pendingApprovals.length) reasons.push('pending_approvals');
  if (b.unresolvedOperations.length) reasons.push('unresolved_side_effects');
  if (h.sourceStopId && run(state, h.sourceRunId).stopObservationId !== h.sourceStopId) reasons.push('source_observation_changed');
  if (h.stage === 'ready_to_activate' && (run(state, h.targetRunId).status !== 'synthetic_readonly' || run(state, h.targetRunId).stopObservationId)) reasons.push('target_readonly_unverified');
  if (!['ready_to_activate','active'].includes(h.stage)) reasons.push('not_ready_to_activate');
  const activationStatus = h.stage === 'active' ? 'already_active_simulation' : h.closed ? 'closed' :
    reasons.length ? 'blocked' : 'awaiting_final_observation';
  return { id: h.id, stage: h.stage, revision: h.revision, workspaceId: w.id, reserved: w.handoffId === h.id,
    activationStatus, reasons, ...b, nativeExecutionAllowed: false, evidenceClass: 'synthetic-contract-only' };
}

export function reduceControl(state, event) {
  const d = event.data;
  switch (event.type) {
    case 'workspace.registered': {
      id(d.id); requireThat(state.project?.id === d.projectId && !state.workspaces[d.id], 'INVALID_EVENT', 'Project mismatch or workspace exists');
      const i = d.identity;
      requireThat(i && i.version === 1, 'INVALID_INPUT', 'Workspace identity version required');
      for (const k of ['canonicalPath', 'host', 'device', 'fileId', 'birthtimeNs']) text(i[k], k, 4096);
      requireThat(path.isAbsolute(i.canonicalPath) && keyPath(i.canonicalPath) === keyPath(state.project.root),
        'PROJECT_IDENTITY_MISMATCH', 'This version binds only the registered project root');
      requireThat(d.fingerprint === sha256(canonical(i)), 'WORKSPACE_IDENTITY_MISMATCH', 'Identity fingerprint differs');
      requireThat(!Object.values(state.workspaces).some(w => keyPath(w.identity.canonicalPath) === keyPath(i.canonicalPath) || w.fingerprint === d.fingerprint),
        'WORKSPACE_EXISTS', 'Directory aliases cannot create another workspace');
      requireThat(!Object.values(state.leases).some(l => l.active) && !Object.values(state.operations).some(o => ['intent','unknown'].includes(o.status)),
        'WORKSPACE_BUSY', 'Legacy writers or unresolved operations must not disappear during registration');
      state.workspaces[d.id] = { id: d.id, projectId: d.projectId, identity: structuredClone(i), fingerprint: d.fingerprint,
        revision: 1, policyRevision: 1, handoffId: null }; break;
    }
    case 'workspace.policy-changed': {
      const w = workspace(state, d.workspaceId); revision(w, d.expectedRevision); text(d.reason, 'reason');
      w.policyRevision++; w.revision++; break;
    }
    case 'run.bound': {
      id(d.id); id(d.instanceId); const w = workspace(state, d.workspaceId);
      requireThat(state.tasks[id(d.taskId)] && !state.runs[d.id], 'INVALID_EVENT', 'Task missing or run already exists');
      requireThat(!Object.values(state.runs).some(r => r.instanceId === d.instanceId), 'INVALID_EVENT', 'Run instance is already bound');
      text(d.provider, 'provider', 80);
      requireThat(['simulation','native-unverified'].includes(d.mode) && (d.mode !== 'simulation' || d.provider === 'fake'), 'INVALID_INPUT', 'Invalid runtime mode');
      state.runs[d.id] = { id: d.id, taskId: d.taskId, workspaceId: w.id, instanceId: d.instanceId, provider: d.provider,
        mode: d.mode, status: 'bound', revision: 1, leaseEpoch: 0, stopObservationId: null }; break;
    }
    case 'writer.acquired': {
      const r = run(state, d.runId), w = workspace(state, r.workspaceId); simulation(r);
      const old = state.leases[w.id];
      requireThat(!w.handoffId && !old?.active && r.status === 'bound' && !r.stopObservationId, 'WORKSPACE_BUSY', 'Workspace or run is not available');
      requireThat(d.expectedEpoch === (old?.epoch ?? 0), 'LEASE_CONFLICT', 'Stale workspace epoch');
      noBlockers(state, w.id);
      noUncertainPriorWriter(state, w.id, r.id);
      const epoch = (old?.epoch ?? 0) + 1;
      state.leases[w.id] = { workspaceId: w.id, runId: r.id, epoch, active: true, authority: 'simulation-only',
        taskRevision: state.tasks[r.taskId].revision, policyRevision: w.policyRevision };
      r.leaseEpoch = epoch; r.status = 'simulation_writing'; r.revision++; break;
    }
    case 'run.stop-observed': {
      id(d.id); requireThat(!state.stopObservations[d.id], 'INVALID_EVENT', 'Stop observation exists');
      const r = run(state, d.runId); revision(r, d.expectedRevision);
      requireThat(d.instanceId === r.instanceId && d.leaseEpoch === r.leaseEpoch, 'RUN_IDENTITY_MISMATCH', 'Stop observation belongs to a different instance or epoch');
      requireThat(['synthetic','reported'].includes(d.evidenceClass) && ['process-tree','direct-child'].includes(d.scope) &&
        ['stopped','running','unknown'].includes(d.outcome), 'INVALID_INPUT', 'Invalid stop observation');
      if (d.evidenceClass === 'synthetic') simulation(r);
      timestamp(event.at); text(d.detail, 'detail');
      const previous = state.stopObservations[r.stopObservationId];
      requireThat(!previous || timestamp(event.at) > timestamp(previous.at), 'STALE_OBSERVATION', 'Stop observations must be newer than the last one');
      state.stopObservations[d.id] = { id: d.id, runId: r.id, instanceId: r.instanceId, workspaceId: r.workspaceId,
        leaseEpoch: r.leaseEpoch, evidenceClass: d.evidenceClass, scope: d.scope, outcome: d.outcome, detail: d.detail, at: event.at };
      r.stopObservationId = d.id; r.status = stopVerified(state, r) ? 'synthetic_stopped' : 'needs_attention'; r.revision++; break;
    }
    case 'writer.released': {
      const r = run(state, d.runId), w = workspace(state, r.workspaceId), l = leaseFor(state, r, d.epoch);
      requireThat(!w.handoffId, 'HANDOFF_CONFLICT', 'Use handoff cleanup while workspace is reserved'); requireStopped(state, r);
      l.active = false; break;
    }
    case 'approval.requested': {
      id(d.id); requireThat(!state.approvals[d.id], 'INVALID_EVENT', 'Approval exists');
      const r = run(state, d.runId); assertSimulationWriter(state, r.id, d.leaseEpoch); checkHash(d.actionHash); text(d.scope, 'scope');
      const w = workspace(state, r.workspaceId);
      state.approvals[d.id] = { id: d.id, runId: r.id, workspaceId: w.id, instanceId: r.instanceId, leaseEpoch: d.leaseEpoch,
        taskRevision: state.tasks[r.taskId].revision, policyRevision: w.policyRevision, actionHash: d.actionHash, scope: d.scope,
        status: 'pending', revision: 1 }; break;
    }
    case 'approval.resolved': {
      const a = state.approvals[id(d.id)]; revision(a, d.expectedRevision);
      requireThat(a.status === 'pending' && ['approved','denied','cancelled'].includes(d.decision), 'INVALID_EVENT', 'Approval is not pending or decision invalid');
      requireThat(a.actionHash === d.actionHash, 'APPROVAL_SCOPE_MISMATCH', 'Approval action changed');
      if (d.decision === 'approved') {
        const r = run(state, a.runId), w = workspace(state, a.workspaceId); leaseFor(state, r, a.leaseEpoch);
        requireThat(!w.handoffId && r.status === 'simulation_writing' && !r.stopObservationId &&
          a.taskRevision === state.tasks[r.taskId].revision && a.policyRevision === w.policyRevision,
          'APPROVAL_SCOPE_MISMATCH', 'Approval is stale or dispatch frozen');
      }
      a.status = d.decision; a.revision++; break;
    }
    case 'handoff.requested': {
      id(d.id); requireThat(!state.handoffs[d.id], 'HANDOFF_CONFLICT', 'Handoff already exists');
      const source = run(state, d.sourceRunId), target = run(state, d.targetRunId), w = workspace(state, source.workspaceId);
      simulation(source); simulation(target); revision(state.tasks[source.taskId], d.taskRevision); leaseFor(state, source, d.sourceEpoch);
      requireThat(!w.handoffId && source.id !== target.id && target.workspaceId === w.id && target.taskId === source.taskId &&
        target.status === 'bound' && !target.stopObservationId, 'HANDOFF_CONFLICT', 'Workspace or target unavailable');
      timestamp(event.at);
      state.handoffs[d.id] = { id: d.id, workspaceId: w.id, taskId: source.taskId, taskRevision: d.taskRevision,
        sourceRunId: source.id, sourceEpoch: d.sourceEpoch, targetRunId: target.id, policyRevision: w.policyRevision,
        stage: 'requested', revision: 1, lastAt: event.at, targetStarted: false, closed: false, authority: 'simulation-only' };
      w.handoffId = d.id; break;
    }
    case 'handoff.advanced': {
      const h = handoff(state, d), w = pinnedState(state, h);
      const source = run(state, h.sourceRunId), target = run(state, h.targetRunId);
      requireThat(HANDOFF_STAGES[HANDOFF_STAGES.indexOf(h.stage) + 1] === d.to && HANDOFF_STAGES.includes(h.stage) && h.stage !== 'active',
        'HANDOFF_PHASE', 'Stages cannot be skipped or repeated');
      requireThat(timestamp(event.at) >= timestamp(h.lastAt), 'INVALID_INPUT', 'Handoff time moved backwards');
      if (d.to !== 'draining') requireStopped(state, source);
      if (d.to === 'snapshotting') h.sourceStopId = source.stopObservationId;
      if (!['draining','snapshotting'].includes(d.to)) requireThat(source.stopObservationId === h.sourceStopId, 'STOP_EVIDENCE_CHANGED', 'Source observation changed; review a new handoff');
      if (d.to === 'review_required') {
        id(d.checkpointId); checkHash(d.manifestHash); checkHash(d.contentFingerprint);
        requireThat(d.workspaceFingerprint === w.fingerprint && d.evidenceClass === 'synthetic' && d.complete === true,
          'SNAPSHOT_UNVERIFIED', 'Only complete synthetic snapshot receipts accepted here');
        h.snapshot = { checkpointId: d.checkpointId, manifestHash: d.manifestHash, contentFingerprint: d.contentFingerprint, workspaceFingerprint: w.fingerprint };
      }
      if (d.to === 'preflighting') {
        requireThat(d.targetRunId === target.id && d.checkpointId === h.snapshot.checkpointId && d.manifestHash === h.snapshot.manifestHash &&
          d.taskRevision === h.taskRevision && d.policyRevision === h.policyRevision && d.confirmShare === true,
          'APPROVAL_SCOPE_MISMATCH', 'Share decision must bind exact target, task, policy and snapshot');
        requireThat(timestamp(d.expiresAt) > timestamp(event.at), 'APPROVAL_EXPIRED', 'Share approval expired');
        h.shareApproval = { targetRunId: target.id, ...h.snapshot, taskRevision: h.taskRevision, policyRevision: h.policyRevision, expiresAt: d.expiresAt };
      }
      if (['bootstrapping','verifying','ready_to_activate','active'].includes(d.to)) approvalCurrent(h, event.at);
      if (d.to === 'bootstrapping') {
        requireThat(d.evidenceClass === 'synthetic' && d.readOnlyCapable === true && target.status === 'bound' && !target.stopObservationId,
          'CAPABILITY_UNVERIFIED', 'Read-only capability not established');
        h.targetStarted = true; target.status = 'bootstrap_reserved'; target.revision++;
      }
      if (d.to === 'verifying') {
        requireThat(d.instanceId === target.instanceId && d.evidenceClass === 'synthetic' && d.observedMode === 'read-only' &&
          target.status === 'bootstrap_reserved' && !target.stopObservationId, 'TARGET_MODE_UNVERIFIED', 'Expected matching read-only target receipt');
        target.status = 'synthetic_readonly'; target.revision++;
      }
      if (d.to === 'ready_to_activate') {
        requireThat(d.checkpointId === h.snapshot.checkpointId && d.manifestHash === h.snapshot.manifestHash && d.taskRevision === h.taskRevision &&
          Array.isArray(d.missingCapabilities) && !d.missingCapabilities.length && Array.isArray(d.contradictions) && !d.contradictions.length,
          'ACK_MISMATCH', 'Target acknowledgement differs or reports blockers');
        exactSet(d.unknownOperationIds, unresolvedForWorkspace(state, w.id).map(o => o.id)); text(d.firstAction, 'firstAction');
        h.ack = { unknownOperationIds: [...d.unknownOperationIds], firstAction: d.firstAction };
      }
      if (d.to === 'active') {
        noBlockers(state, w.id);
        noUncertainPriorWriter(state, w.id, target.id);
        exactSet(h.ack.unknownOperationIds, unresolvedForWorkspace(state, w.id).map(o => o.id));
        requireThat(target.status === 'synthetic_readonly' && !target.stopObservationId && d.instanceId === target.instanceId &&
          d.workspaceFingerprint === w.fingerprint && d.contentFingerprint === h.snapshot.contentFingerprint && d.evidenceClass === 'synthetic',
          'ACTIVATION_UNVERIFIED', 'Target mode or final workspace observation differs');
        const epoch = h.sourceEpoch + 1;
        state.leases[w.id] = { workspaceId: w.id, runId: target.id, epoch, active: true, authority: 'simulation-only',
          taskRevision: h.taskRevision, policyRevision: h.policyRevision };
        target.leaseEpoch = epoch; target.status = 'simulation_writing'; target.revision++; w.handoffId = null;
      }
      h.stage = d.to; h.revision++; h.lastAt = event.at; break;
    }
    case 'handoff.failed':
    case 'handoff.cancelled': {
      const h = handoff(state, d);
      requireThat(!['active','cancelled'].includes(h.stage) && !h.closed, 'HANDOFF_PHASE', 'Cannot cancel/replace a terminal handoff');
      text(d.reason, 'reason'); timestamp(event.at);
      h.previousStage = h.stage; h.stage = event.type === 'handoff.failed' ? 'needs_attention' : 'cancelled';
      h.reason = d.reason; h.revision++; h.lastAt = event.at;
      // Reservation and old lease remain. No automatic restart, release or retry.
      break;
    }
    case 'handoff.closed': {
      const h = handoff(state, d), w = workspace(state, h.workspaceId);
      requireThat(['cancelled','needs_attention'].includes(h.stage) && !h.closed && w.handoffId === h.id, 'HANDOFF_PHASE', 'Cleanup not available');
      const source = run(state, h.sourceRunId); requireStopped(state, source);
      if (h.targetStarted) requireStopped(state, run(state, h.targetRunId));
      const l = leaseFor(state, source, h.sourceEpoch);
      l.active = false; w.handoffId = null; h.closed = true; h.revision++; break;
    }
    default: return false;
  }
  return true;
}
