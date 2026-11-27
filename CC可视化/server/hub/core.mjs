import { HubError, requireThat, text, id, revision } from './schema.mjs';
import { reduceControl, assertOperationAllowed } from './control-state.mjs';
export * from './schema.mjs';
export const initialState = () => ({ project: null, tasks: {}, memories: {}, runs: {}, leases: {}, operations: {}, checkpoints: {},
  workspaces: {}, stopObservations: {}, approvals: {}, handoffs: {} });

// Pure reducer: no IO, provider calls, timers, or process management.
export function reduce(state, event) {
  requireThat(event && typeof event.type === 'string', 'INVALID_EVENT', 'Event type required');
  const d = event.data;
  requireThat(d && typeof d === 'object', 'INVALID_EVENT', 'Event data required');
  switch (event.type) {
    case 'project.created':
      requireThat(!state.project, 'ALREADY_INITIALIZED', 'Project already exists');
      id(d.id); text(d.root, 'root');
      state.project = { ...d, revision: 1 }; break;
    case 'task.created':
      id(d.id); requireThat(state.project && !state.tasks[d.id], 'INVALID_EVENT', 'Project missing or task already exists');
      text(d.goal, 'goal'); text(d.acceptance, 'acceptance');
      requireThat(typeof d.constraints === 'string', 'INVALID_INPUT', 'constraints must be text');
      state.tasks[d.id] = { ...d, status: 'ready', revision: 1, progress: [] }; break;
    case 'task.progress': {
      const t = state.tasks[id(d.taskId)]; revision(t, d.expectedRevision);
      text(d.summary, 'summary'); text(d.next, 'next action');
      t.progress.push({ summary: d.summary, next: d.next, at: event.at ?? null, evidenceStatus: 'reported' });
      t.revision++; break;
    }
    case 'memory.proposed':
      id(d.id); text(d.claim, 'claim'); text(d.source, 'source');
      requireThat(!state.memories[d.id], 'INVALID_EVENT', 'Memory already exists');
      state.memories[d.id] = { ...d, status: 'proposed', evidenceStatus: 'unverified', revision: 1 }; break;
    case 'memory.revised': {
      const m = state.memories[id(d.id)]; revision(m, d.expectedRevision);
      text(d.claim, 'claim'); text(d.source, 'source');
      m.claim = d.claim; m.source = d.source; m.revision++;
      m.status = 'proposed'; m.evidenceStatus = 'unverified'; break;
    }
    case 'run.created':
      id(d.id); id(d.taskId); text(d.provider, 'provider', 80);
      requireThat(!Object.hasOwn(d, 'workspaceId'), 'INVALID_EVENT', 'Use run.bound for workspace-bound runs');
      requireThat(state.tasks[d.taskId] && !state.runs[d.id], 'INVALID_EVENT', 'Task missing or run exists');
      state.runs[d.id] = { ...d, status: 'recorded', revision: 1 }; break;
    case 'lease.acquired': {
      requireThat(!Object.keys(state.workspaces).length, 'WORKSPACE_MANAGED', 'Legacy path leases cannot control registered workspaces');
      const r = state.runs[id(d.runId)]; text(d.workspace, 'workspace');
      requireThat(!['__proto__','constructor','prototype'].includes(d.workspace), 'INVALID_INPUT', 'Invalid workspace key');
      requireThat(r, 'INVALID_EVENT', 'Run missing');
      const old = state.leases[d.workspace];
      requireThat(!old?.active, 'WORKSPACE_BUSY', 'Workspace already has a writer');
      state.leases[d.workspace] = { runId: d.runId, epoch: (old?.epoch || 0) + 1, active: true };
      break;
    }
    case 'lease.released': {
      requireThat(!Object.keys(state.workspaces).length, 'WORKSPACE_MANAGED', 'Boolean stop confirmation cannot release a managed writer');
      const lease = state.leases[d.workspace];
      requireThat(lease?.active && lease.runId === d.runId && lease.epoch === d.epoch,
        'LEASE_CONFLICT', 'Lease owner/epoch mismatch');
      // This is a control-layer assertion, not native-process verification.
      requireThat(d.stopConfirmed === true, 'NATIVE_RUN_UNCERTAIN', 'Cannot release an unconfirmed writer');
      lease.active = false; break;
    }
    case 'operation.recorded': {
      id(d.id); requireThat(state.runs[id(d.runId)], 'INVALID_EVENT', 'Run missing');
      requireThat(!state.operations[d.id], 'INVALID_EVENT', 'Operation exists');
      requireThat(['read', 'write', 'external'].includes(d.risk), 'INVALID_INPUT', 'Unknown risk class');
      text(d.description, 'description');
      assertOperationAllowed(state, d);
      state.operations[d.id] = { ...d, status: 'intent' }; break;
    }
    case 'operation.result': {
      const op = state.operations[id(d.id)];
      requireThat(op && op.status === 'intent', 'INVALID_EVENT', 'Operation missing or already settled');
      requireThat(['succeeded', 'failed', 'unknown'].includes(d.status), 'INVALID_INPUT', 'Unknown result status');
      op.status = d.status; break;
    }
    case 'checkpoint.created':
      id(d.id); requireThat(state.tasks[id(d.taskId)] && !state.checkpoints[d.id], 'INVALID_EVENT', 'Task missing or checkpoint exists');
      requireThat(/^[a-f0-9]{64}$/.test(d.manifestHash), 'INVALID_INPUT', 'Manifest hash missing');
      state.checkpoints[d.id] = { ...d }; break;
    default:
      if (!reduceControl(state, event)) throw new HubError('INVALID_EVENT', `Unsupported event: ${event.type}`);
  }
  return state;
}
