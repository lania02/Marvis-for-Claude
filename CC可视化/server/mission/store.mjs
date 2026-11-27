// Mission Control 内存状态 + 索引 + 订阅。
// 职责：吃 AgentEvent、维护 SessionView、维护注意力队列、触发广播、落盘交给 persist。
import {
  applyEvent,
  attentionWeight,
  clearAttention,
  freshSession,
  keyOf,
  nowISO,
  setAttention,
  stalledAttention,
  textForEvent,
} from "./core.mjs";

const OFFLINE_BY_PROVIDER = {
  codex: 15 * 60 * 1000,
  dsh: 30 * 60 * 1000,
  claude: 45 * 60 * 1000,
  gemini: 60 * 1000,
};

export function createStore({
  persist = null,
  stalledMs = 90_000,
  longToolMs = 300_000,
  maxTools = 40,
  maxRecent = 120,
  maxSessions = 400,
  maxSeenEventIds = 20_000,
  maxSourceCursors = 4096,
} = {}) {
  const sessions = new Map();
  const recent = [];
  const listeners = new Set();
  const seenEventIds = new Set();
  const sourceCursors = new Map();
  const journalCursors = new Map();
  let seq = 0;
  let lastEventAt = null;
  let notifyScheduled = false;
  let dirty = false;

  function ensureSession(event) {
    let s = sessions.get(event.sessionKey);
    if (s) return s;
    const d = event.data || {};
    const nativeId = d.nativeId || event.sessionKey.slice(String(event.provider).length + 1);
    s = freshSession({
      provider: event.provider,
      nativeId,
      at: event.at || nowISO(),
      source: d.source || "unknown",
      confidence: d.confidence || "unknown",
    });
    sessions.set(event.sessionKey, s);
    evictIfNeeded(event.sessionKey);
    return s;
  }

  function evictIfNeeded(keepKey) {
    if (sessions.size <= maxSessions) return;
    const candidates = [...sessions.values()]
      .filter((s) => s.key !== keepKey && (s.presence === "offline" || s.provenance.stale) && !s.attention)
      .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
    for (const victim of candidates) {
      if (sessions.size <= maxSessions) break;
      sessions.delete(victim.key);
    }
  }

  function sourcePosition(event) {
    const cursor = event?.sourceCursor;
    if (!cursor || typeof cursor.source !== "string" || !cursor.source || !Number.isSafeInteger(cursor.position) || cursor.position < 0) return null;
    return cursor;
  }

  function duplicate(event) {
    if (event.id && seenEventIds.has(event.id)) return true;
    const cursor = sourcePosition(event);
    return !!cursor && sourceCursors.has(cursor.source) && cursor.position <= sourceCursors.get(cursor.source);
  }

  function remember(event) {
    if (typeof event.id === "string" && event.id) {
      seenEventIds.add(event.id);
      while (seenEventIds.size > maxSeenEventIds) seenEventIds.delete(seenEventIds.values().next().value);
    }
    const cursor = sourcePosition(event);
    if (cursor) {
      sourceCursors.set(cursor.source, Math.max(cursor.position, sourceCursors.get(cursor.source) ?? -1));
      while (sourceCursors.size > maxSourceCursors) sourceCursors.delete(sourceCursors.keys().next().value);
    }
  }

  function recordJournal(cursor) {
    if (typeof cursor?.file !== "string" || !Number.isSafeInteger(cursor.offset) || cursor.offset < 0) return;
    journalCursors.set(cursor.file, Math.max(cursor.offset, journalCursors.get(cursor.file) || 0));
  }

  function advanceEventTime(at) {
    if (!lastEventAt || Date.parse(at) > Date.parse(lastEventAt)) lastEventAt = at;
  }

  function trimTools(session) {
    if (session.tools.length <= maxTools) return;
    // Preserve all in-flight tools; remove oldest completed records first.
    const running = session.tools.filter(t => t.status === "running");
    const finished = session.tools.filter(t => t.status !== "running");
    const finishedBudget = Math.max(0, maxTools - running.length);
    const kept = new Set([...running, ...(finishedBudget ? finished.slice(-finishedBudget) : [])]);
    session.tools = session.tools.filter(t => kept.has(t));
  }

  function pushRecent(event, session) {
    const text = textForEvent(event, session);
    if (!text) return;
    recent.unshift({
      at: event.at || nowISO(),
      provider: event.provider,
      key: event.sessionKey,
      type: event.type,
      text,
    });
    if (recent.length > maxRecent) recent.length = maxRecent;
  }

  // 落盘：事件 → persist（持久化失败绝不能影响状态）
  function emit(event) {
    if (!event || !event.sessionKey) return false;
    if (event.at != null && !Number.isFinite(Date.parse(event.at))) return false;
    if (duplicate(event)) return false;
    const at = event.at || nowISO();
    const normalized = { v: 1, ...event, at };
    const session = ensureSession(normalized);
    const changed = applyEvent(session, normalized);
    remember(normalized);
    trimTools(session);
    seq += 1;
    advanceEventTime(at);
    dirty = true;
    if (normalized.type !== "heartbeat") {
      pushRecent(normalized, session);
      try {
        recordJournal(persist?.append(normalized));
      } catch {
        /* 忽略持久化错误 */
      }
    }
    scheduleNotify();
    return changed;
  }

  function scheduleNotify() {
    if (notifyScheduled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
      notifyScheduled = false;
      if (!listeners.size) return;
      const snap = snapshot();
      for (const fn of listeners) {
        try {
          fn(snap);
        } catch {
          /* 单个订阅者异常不影响其它订阅者 */
        }
      }
    });
  }

  // Silence makes observation stale; it does not prove the process has exited.
  function tick(nowMs = Date.now()) {
    let changed = false;
    for (const s of sessions.values()) {
      const age = nowMs - Date.parse(s.provenance.lastEventAt || s.updatedAt);
      const offlineAfter = OFFLINE_BY_PROVIDER[s.provider] ?? 30 * 60 * 1000;
      if (s.presence === "online" && Number.isFinite(age) && age > offlineAfter) {
        s.presence = "unknown";
        s.provenance.stale = true;
        changed = true;
      }
      const stalled = stalledAttention(s, nowMs, { stalledMs, longToolMs });
      if (stalled) {
        if (!s.attention || s.attention.kind !== "stalled" || s.attention.toolId !== stalled.toolId) {
          s.attention = stalled;
          changed = true;
        }
      } else if (s.attention?.kind === "stalled") {
        s.attention = null;
        changed = true;
      }
    }
    if (changed) {
      dirty = true;
      scheduleNotify();
    }
    return changed;
  }

  function publicSession(s) {
    return {
      key: s.key,
      provider: s.provider,
      nativeId: s.nativeId,
      parentKey: s.parentKey,
      subagent: s.subagent,
      workspace: s.workspace,
      title: s.title,
      model: s.model,
      presence: s.presence,
      phase: s.phase,
      attention: s.attention,
      activity: s.activity,
      progress: s.progress,
      subagents: s.subagents,
      metrics: s.metrics,
      capabilities: s.capabilities,
      provenance: s.provenance,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      turnActive: s.turnActive,
      lastActivityAt: s.lastActivityAt,
      hasDirectEvents: s.hasDirectEvents,
      badge: {
        tools: s.metrics.toolCalls,
        turns: s.metrics.turns,
        running: s.tools.filter((t) => t.status === "running").length,
      },
      tools: s.tools,
      lastMessage: s.lastMessage,
      lastUserMessage: s.lastUserMessage,
      lastError: s.lastError,
      detail: s.detail,
    };
  }

  // Internal recovery metadata stays out of public HTTP/SSE snapshots.
  function recoverySnapshot() {
    return {
      ...snapshot(),
      snapshotVersion: 2,
      seenEventIds: [...seenEventIds],
      sourceCursors: Object.fromEntries(sourceCursors),
      journalCursors: Object.fromEntries(journalCursors),
    };
  }

  function sessionPriority(s) {
    const weight = attentionWeight(s.attention);
    const presenceRank = s.presence === "online" ? 1 : 0;
    return [weight, presenceRank, Date.parse(s.updatedAt) || 0];
  }

  function sortSessions(list) {
    return list.sort((a, b) => {
      const [aw, ap, at] = sessionPriority(a);
      const [bw, bp, bt] = sessionPriority(b);
      if (bw !== aw) return bw - aw;
      if (bp !== ap) return bp - ap;
      return bt - at;
    });
  }

  function snapshot() {
    const list = sortSessions([...sessions.values()]);
    const attention = list
      .filter((s) => s.attention)
      .map((s) => ({
        key: s.key,
        provider: s.provider,
        nativeId: s.nativeId,
        title: s.title,
        workspace: s.workspace,
        kind: s.attention.kind,
        since: s.attention.since,
        summary: s.attention.summary,
        resolvable: s.attention.resolvable === true,
        id: s.attention.id || null,
        risk: s.attention.risk || null,
        inferred: s.attention.inferred === true,
        weight: attentionWeight(s.attention),
      }));
    const stats = {
      sessions: list.length,
      running: list.filter((s) => s.presence === "online" && (s.phase === "thinking" || s.phase === "acting")).length,
      waiting: attention.length,
      offline: list.filter((s) => s.presence === "offline").length,
      tools: list.reduce((n, s) => n + (s.metrics.toolCalls || 0), 0),
      tokensIn: list.reduce((n, s) => n + (s.metrics.tokensIn || 0), 0),
      tokensOut: list.reduce((n, s) => n + (s.metrics.tokensOut || 0), 0),
    };
    return {
      seq,
      updatedAt: nowISO(),
      lastEventAt,
      stats,
      sessions: list.map(publicSession),
      attention,
      recent,
    };
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function dismiss(key) {
    const s = sessions.get(key);
    if (!s) return false;
    const changed = clearAttention(s);
    if (changed) {
      dirty = true;
      scheduleNotify();
    }
    return changed;
  }

  function setAttentionFor(key, attention) {
    let s = sessions.get(key);
    if (!s) {
      const provider = String(key).split(":")[0] || "unknown";
      const nativeId = String(key).slice(provider.length + 1);
      s = freshSession({ provider, nativeId, source: "hook", confidence: "exact" });
      sessions.set(key, s);
    }
    const changed = setAttention(s, attention, attention.since || nowISO());
    if (changed) {
      dirty = true;
      scheduleNotify();
    }
    return changed;
  }

  function clearAttentionFor(key, kinds = null) {
    const s = sessions.get(key);
    if (!s) return false;
    const changed = clearAttention(s, kinds);
    if (changed) {
      dirty = true;
      scheduleNotify();
    }
    return changed;
  }

  // 冷启动：先恢复快照，再重放快照之后的事件；两者都不再落盘、不广播。
  function hydrate({ snapshot: snap, events = [] } = {}) {
    if (snap?.sessions?.length) {
      for (const raw of snap.sessions) {
        const s = restoreSession(raw);
        sessions.set(s.key, s);
      }
      seq = Number(snap.seq) || 0;
      if (Array.isArray(snap.recent)) recent.push(...snap.recent.slice(0, maxRecent));
    }
    lastEventAt = snap?.lastEventAt || null;
    for (const id of (snap?.seenEventIds || []).slice(-maxSeenEventIds)) if (typeof id === "string") seenEventIds.add(id);
    for (const [source, position] of Object.entries(snap?.sourceCursors || {}).slice(-maxSourceCursors)) {
      if (Number.isSafeInteger(position) && position >= 0) sourceCursors.set(source, position);
    }
    for (const [file, offset] of Object.entries(snap?.journalCursors || {})) recordJournal({ file, offset });
    const since = snap?.lastEventAt ? Date.parse(snap.lastEventAt) : -Infinity;
    let applied = 0;
    for (const event of events) {
      if (!event || !event.sessionKey) continue;
      const at = Date.parse(event.at || "");
      const cursor = event.journalCursor;
      const included = cursor && Number.isSafeInteger(cursor.offset) && cursor.offset <= (journalCursors.get(cursor.file) || 0);
      // Old snapshots have no journal position. Only they retain timestamp fallback.
      const legacyIncluded = !snap?.journalCursors && Number.isFinite(since) && Number.isFinite(at) && at <= since;
      if (included || legacyIncluded || duplicate(event)) {
        remember(event);
        recordJournal(cursor);
        continue;
      }
      const s = ensureSession(event);
      applyEvent(s, event);
      remember(event);
      recordJournal(cursor);
      trimTools(s);
      if (event.type !== "heartbeat") pushRecent(event, s);
      seq += 1;
      advanceEventTime(event.at);
      applied += 1;
    }
    if (applied || snap) scheduleNotify();
    return { restored: snap?.sessions?.length || 0, replayed: applied };
  }

  function restoreSession(raw) {
    const s = freshSession({
      provider: raw.provider,
      nativeId: raw.nativeId,
      at: raw.createdAt || nowISO(),
      source: raw.provenance?.source || "unknown",
      confidence: raw.provenance?.confidence || "unknown",
    });
    Object.assign(s, raw, {
      workspace: raw.workspace || s.workspace,
      metrics: { ...s.metrics, ...(raw.metrics || {}) },
      capabilities: { ...s.capabilities, ...(raw.capabilities || {}) },
      provenance: { ...s.provenance, ...(raw.provenance || {}) },
      subagents: Array.isArray(raw.subagents) ? raw.subagents : [],
      tools: Array.isArray(raw.tools) ? raw.tools : [],
      attention: raw.attention || null,
      progress: raw.progress || null,
      activity: raw.activity || null,
      hasDirectEvents: raw.hasDirectEvents ?? (["hook", "event-bus"].includes(raw.provenance?.source) && raw.provenance?.confidence === "exact"),
    });
    return s;
  }

  function consumeDirty() {
    const value = dirty;
    dirty = false;
    return value;
  }

  return {
    emit,
    tick,
    snapshot,
    recoverySnapshot,
    subscribe,
    dismiss,
    setAttentionFor,
    clearAttentionFor,
    hydrate,
    consumeDirty,
    get size() {
      return sessions.size;
    },
    get(key) {
      return sessions.get(key) || null;
    },
    all() {
      return [...sessions.values()];
    },
    keyOf,
  };
}
