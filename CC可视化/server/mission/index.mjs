// Mission Control 门面：组装 store / persist / 四个 provider adapter / registry。
// server.mjs 只需要 createMission()、ingestClaude()、snapshot()、subscribe() 这几个动作。
import { createStore } from "./store.mjs";
import { createPersistence, defaultDataDir } from "./persist.mjs";
import { createClaudeAdapter } from "./providers/claude.mjs";
import { createCodexAdapter, defaultCodexSessionsRoot } from "./providers/codex.mjs";
import { createDshAdapter, resolveDshUrl } from "./providers/dsh.mjs";
import { createGeminiAdapter, probeGemini } from "./providers/gemini.mjs";
import { createRegistry } from "./registry.mjs";
import { keyOf } from "./core.mjs";
import { createProjectCatalog } from "./projects.mjs";

export function createMission({
  dataDir = defaultDataDir(),
  dshUrl = resolveDshUrl(),
  codexRoot = defaultCodexSessionsRoot(),
  geminiProbe = probeGemini,
  stalledMs = 90_000,
  longToolMs = 300_000,
  tickMs = 5000,
  snapshotMs = 5000,
  logger = console,
} = {}) {
  const persist = createPersistence({ dir: dataDir });
  const store = createStore({ persist, stalledMs, longToolMs });
  const approvalKeys = new Map(); // approvalId -> sessionKey
  const listeners = new Set();
  function notify() {
    if (!listeners.size) return;
    const value = snapshot();
    for (const fn of listeners) {
      try { fn(value); } catch { /* one viewer cannot stop collection */ }
    }
  }
  const catalog = createProjectCatalog({ dir: dataDir, onChange: notify });
  store.subscribe(notify);

  let registry;
  const emit = (event) => {
    store.emit(event);
    registry?.markEvent(event.provider);
    return event;
  };

  const adapters = {
    claude: createClaudeAdapter({ emit }),
    codex: createCodexAdapter({ emit, root: codexRoot }),
    dsh: createDshAdapter({ emit, url: dshUrl }),
    gemini: createGeminiAdapter({ emit, probeFn: geminiProbe }),
  };
  registry = createRegistry({ adapters: Object.values(adapters) });

  let tickTimer = null;
  let snapshotTimer = null;
  let started = false;

  function start() {
    if (started) return;
    started = true;
    try {
      const loaded = persist.load();
      const restored = store.hydrate(loaded);
      logger?.info?.(`[mission] 恢复 ${restored.restored} 个会话、重放 ${restored.replayed} 条事件`);
    } catch (error) {
      logger?.warn?.(`[mission] 历史恢复失败：${error?.message || error}`);
    }
    for (const adapter of Object.values(adapters)) {
      try {
        adapter.start?.();
      } catch (error) {
        logger?.warn?.(`[mission] ${adapter.id} 启动失败：${error?.message || error}`);
      }
    }
    void registry.start();
    store.tick();
    tickTimer = setInterval(() => store.tick(), tickMs);
    tickTimer.unref?.();
    snapshotTimer = setInterval(() => {
      if (store.consumeDirty()) persist.saveSnapshot(store.recoverySnapshot());
    }, snapshotMs);
    snapshotTimer.unref?.();
  }

  function stop() {
    if (tickTimer) clearInterval(tickTimer);
    if (snapshotTimer) clearInterval(snapshotTimer);
    tickTimer = null;
    snapshotTimer = null;
    registry.stop();
    for (const adapter of Object.values(adapters)) {
      try {
        adapter.stop?.();
      } catch {
        /* ignore */
      }
    }
    try {
      persist.saveSnapshot(store.recoverySnapshot());
    } catch {
      /* ignore */
    }
    started = false;
  }

  function snapshot() {
    return catalog.decorate({
      ...store.snapshot(),
      app: { id: "cc-viz-session-tracker", version: 1 },
      adapters: registry.snapshot(),
      storage: persist.info(),
      dsh: { url: adapters.dsh.url, connected: adapters.dsh.connected, balance: adapters.dsh.balance },
    });
  }

  function ingestClaude(payload) {
    adapters.claude.handle(payload);
  }

  function ingestDsh(payload) {
    return adapters.dsh.ingestBridge(payload);
  }

  function onApprovalRequested(approval) {
    if (!approval?.sessionId) return false;
    const key = keyOf("claude", approval.sessionId);
    approvalKeys.set(approval.id, key);
    return store.setAttentionFor(key, {
      kind: "approval",
      summary: `${approval.toolName || "工具"} ${approval.summary || ""}`.trim(),
      resolvable: true,
      id: approval.id,
      risk: "write",
      since: approval.createdAt,
      inferred: false,
    });
  }

  function onApprovalSettled(id) {
    const key = approvalKeys.get(id);
    approvalKeys.delete(id);
    if (!key) return false;
    return store.clearAttentionFor(key, ["approval"]);
  }

  return {
    start,
    stop,
    snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    createProject: catalog.create,
    updateProject: catalog.update,
    assignProject(input) {
      if (!store.get(input?.key)) throw Object.assign(new Error("会话不存在，请刷新后重试"), { status: 404 });
      catalog.assign(input);
    },
    labelSession(input) {
      if (!store.get(input?.key)) throw Object.assign(new Error("会话不存在，请刷新后重试"), { status: 404 });
      catalog.label(input);
    },
    ingestClaude,
    ingestDsh,
    onApprovalRequested,
    onApprovalSettled,
    dismiss: store.dismiss,
    refreshAdapters: () => registry.refresh(),
    adapters,
    store,
    get dataDir() {
      return persist.dir;
    },
  };
}
