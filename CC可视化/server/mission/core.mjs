// Mission Control 统一状态模型：AgentEvent → SessionView。
// 设计原则：provider 只负责把原生事件翻译成下面这套词汇，reducer 保持纯函数。
// 四个正交维度：presence / phase / attention / freshness，外加 provenance 说明来源与置信度。
import { randomUUID } from "node:crypto";

export const PROVIDER_IDS = ["claude", "codex", "dsh", "gemini"];
const CACHE_DIRECT_GRACE_MS = 2 * 60_000;

// 注意力权重：数值越大越需要人。WAITING 永远压过 WORKING。
export const ATTENTION_WEIGHT = Object.freeze({
  approval: 100,
  question: 90,
  error: 80,
  quota: 70,
  stalled: 60,
});

export const EVENT_TYPES = Object.freeze([
  "session.upsert",
  "session.ended",
  "turn.started",
  "turn.finished",
  "message.user",
  "message.assistant",
  "tool.started",
  "tool.finished",
  "subagent.started",
  "subagent.finished",
  "phase.set",
  "todo.updated",
  "metric.updated",
  "presence.changed",
  "attention.set",
  "attention.clear",
  "heartbeat",
]);

export function nowISO() {
  return new Date().toISOString();
}

export function eventId() {
  return randomUUID();
}

export function keyOf(provider, nativeId) {
  return `${provider}:${nativeId}`;
}

export function clip(value, max = 240) {
  if (value == null) return "";
  let s = typeof value === "string" ? value : safeStringify(value);
  s = String(s).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max) + "…" : s;
}

function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function baseName(p) {
  if (!p) return "";
  const segs = String(p).split(/[\\/]+/).filter(Boolean);
  return segs[segs.length - 1] || String(p);
}

export function workspaceOf(cwd) {
  const path = cwd ? String(cwd) : "";
  return { path, name: baseName(path) || "(未命名)", repo: null };
}

export function makeEvent(provider, sessionKey, type, data = {}, at = nowISO()) {
  return { v: 1, id: eventId(), at, provider, sessionKey, type, data };
}

// 这些工具天然可能跑很久，卡住阈值放宽，避免正常长任务被误报 stalled。
const LONG_TOOL_RE = /(^|[_\-.])(bash|shell|shell_command|exec|pwsh|powershell|terminal|wait|sleep|test|tests|pytest|vitest|jest|build|compile|install|deploy)([_\-.]|$)/i;

export function isLongTool(name) {
  return LONG_TOOL_RE.test(String(name || ""));
}

export function defaultCapabilities(provider) {
  switch (provider) {
    case "claude":
      // 终端会话不能注入 prompt；approve 只对自管会话的审批卡有意义。
      return { prompt: false, approve: true, stop: false, focus: false, resume: false, open: false };
    case "codex":
      // P0 只读：rollout 观测，不做控制。
      return { prompt: false, approve: false, stop: false, focus: false, resume: false, open: false };
    case "dsh":
      // P0 先用 dafeiyu SSE 观测；bridge 的控制面在 P2。
      return { prompt: false, approve: false, stop: false, focus: false, resume: false, open: true };
    case "gemini":
      return { prompt: false, approve: false, stop: false, focus: false, resume: false, open: false };
    default:
      return { prompt: false, approve: false, stop: false, focus: false, resume: false, open: false };
  }
}

export function freshSession({
  provider,
  nativeId,
  parentKey = null,
  subagent = false,
  workspace = null,
  title = "",
  model = null,
  source = "unknown",
  confidence = "unknown",
  presence = "unknown",
  at = nowISO(),
} = {}) {
  return {
    key: keyOf(provider, nativeId),
    provider,
    nativeId: String(nativeId ?? ""),
    parentKey: parentKey || null,
    subagent: !!subagent,
    workspace: workspace || workspaceOf(""),
    title: title || String(nativeId ?? ""),
    model: model || null,
    presence,
    phase: "idle",
    attention: null,
    activity: null,
    progress: null,
    subagents: [],
    metrics: { toolCalls: 0, turns: 0, tokensIn: 0, tokensOut: 0, llmMs: 0, toolMs: 0 },
    capabilities: defaultCapabilities(provider),
    provenance: { source, confidence, lastEventAt: at, lastDirectEventAt: null, stale: false },
    createdAt: at,
    updatedAt: at,
    turnActive: false,
    lastActivityAt: null,
    hasDirectEvents: false,
    tools: [],
    lastMessage: "",
    lastUserMessage: "",
    lastError: null,
    detail: "",
  };
}

export function runningTools(session) {
  return (session.tools || []).filter((t) => t.status === "running");
}

export function openTool(session) {
  const list = runningTools(session);
  return list.length ? list[list.length - 1] : null;
}

export function setAttention(session, attention, at = nowISO()) {
  const next = { since: at, ...attention };
  const current = session.attention;
  if (current && current.kind === next.kind && current.summary === next.summary && current.id === next.id) {
    return false;
  }
  const currentWeight = current ? (ATTENTION_WEIGHT[current.kind] ?? 0) : -1;
  const nextWeight = ATTENTION_WEIGHT[next.kind] ?? 0;
  // 只有更高优先级的注意力才能顶掉当前注意力；同级更新 summary。
  if (current && nextWeight < currentWeight) return false;
  session.attention = next;
  return true;
}

export function clearAttention(session, kinds = null) {
  if (!session.attention) return false;
  if (kinds && !kinds.includes(session.attention.kind)) return false;
  session.attention = null;
  return true;
}

function touch(session, event) {
  const at = event.at || nowISO();
  if (Date.parse(at) < Date.parse(session.updatedAt)) return;
  session.updatedAt = at;
  session.provenance.lastEventAt = session.updatedAt;
  session.provenance.stale = false;
}

function closeOpenTools(session, at, reason) {
  for (const tool of runningTools(session)) {
    // A turn ending is not proof that an unfinished tool succeeded.
    tool.status = reason === "completed" ? "unknown" : "interrupted";
    tool.endedAt = at || nowISO();
  }
}

function clearObservedApproval(session, toolId = null) {
  const a = session.attention;
  if (a?.kind !== "approval" || a.resolvable || a.id) return;
  if ((a.toolId && a.toolId === toolId) || (!a.toolId && !openTool(session))) clearAttention(session, ["approval"]);
}

// 纯 reducer：就地更新 session，返回是否有变化。
export function applyEvent(session, event) {
  if (!session || !event) return false;
  const d = event.data || {};
  const eventTime = Date.parse(event.at);
  const directTime = Date.parse(session.provenance.lastDirectEventAt || (session.hasDirectEvents ? session.lastActivityAt || session.updatedAt : null));
  const historicalTime = Date.parse(session.provenance.lastHistoricalEventAt);
  const newerHistorical = Number.isFinite(eventTime) && Number.isFinite(directTime) && eventTime > directTime &&
    (!Number.isFinite(historicalTime) || eventTime >= historicalTime);
  // Record timestamps can prove a missed lifecycle update. A cache file mtime
  // only becomes useful after direct observations have gone quiet for a while.
  const mayRefreshDirect = newerHistorical && (event.historicalTimestamp === "record" ||
    (Date.now() - directTime >= CACHE_DIRECT_GRACE_MS && eventTime - directTime >= CACHE_DIRECT_GRACE_MS));
  const historicalAgainstDirect = event.historical === true && session.hasDirectEvents === true && !mayRefreshDirect;
  if (historicalAgainstDirect && event.type !== "session.upsert") return false;
  const activityEvent = !["session.upsert", "metric.updated", "heartbeat"].includes(event.type);
  const activityTime = !event.historical && !session.hasDirectEvents ? NaN : Date.parse(session.lastActivityAt);
  // A history backfill must not overwrite a newer live hook's lifecycle state.
  if (activityEvent && Number.isFinite(eventTime) && Number.isFinite(activityTime) && eventTime < activityTime) return false;
  if (activityEvent) session.lastActivityAt = event.at || nowISO();
  if (event.historical && !historicalAgainstDirect && Number.isFinite(eventTime)) {
    if (session.hasDirectEvents && !session.provenance.lastDirectEventAt && Number.isFinite(directTime)) session.provenance.lastDirectEventAt = new Date(directTime).toISOString();
    session.provenance.lastHistoricalEventAt = event.at;
  }
  if (!event.historical && (activityEvent || (event.type === "session.upsert" && ["hook", "event-bus"].includes(d.source)))) {
    session.hasDirectEvents = true;
    if (Number.isFinite(eventTime)) session.provenance.lastDirectEventAt = event.at;
  }
  if (!historicalAgainstDirect) touch(session, event);

  switch (event.type) {
    case "session.upsert": {
      const staleMetadata = Number.isFinite(eventTime) && Number.isFinite(activityTime) && eventTime < activityTime;
      if (d.nativeId) session.nativeId = String(d.nativeId);
      if (d.parentKey !== undefined) session.parentKey = d.parentKey || null;
      if (d.subagent !== undefined) session.subagent = !!d.subagent;
      if (d.cwd && (!historicalAgainstDirect || !session.workspace.path)) session.workspace = workspaceOf(d.cwd);
      if (d.workspace && !historicalAgainstDirect) session.workspace = { ...session.workspace, ...d.workspace };
      if (d.title) session.title = clip(d.title, 120);
      if (d.model && (!historicalAgainstDirect || !session.model)) session.model = d.model;
      if (!historicalAgainstDirect) {
        if (d.source) session.provenance.source = d.source;
        if (d.confidence) session.provenance.confidence = d.confidence;
        if (d.detail) session.detail = clip(d.detail, 200);
        if (d.capabilities) session.capabilities = { ...session.capabilities, ...d.capabilities };
        if (d.presence && !staleMetadata && Number.isFinite(eventTime)) session.presence = event.historical ? "unknown" : d.presence;
      }
      return true;
    }

    case "presence.changed": {
      const next = d.presence || "unknown";
      if (session.presence === next) return false;
      session.presence = next;
      if (next === "offline") clearAttention(session, ["stalled", "question"]);
      return true;
    }

    case "session.ended": {
      session.presence = "offline";
      session.turnActive = false;
      session.phase = d.reason === "error" ? "error" : "done";
      session.activity = null;
      closeOpenTools(session, event.at, "ended");
      if (d.message) session.lastMessage = clip(d.message, 400);
      clearAttention(session, ["stalled", "question", "approval"]);
      return true;
    }

    case "turn.started": {
      session.presence = "online";
      session.provenance.stale = false;
      session.turnActive = true;
      session.phase = "thinking";
      session.activity = null;
      session.lastError = null;
      session.metrics.turns += 1;
      clearAttention(session, ["question", "stalled", "error", "quota"]);
      if (d.prompt) session.lastUserMessage = clip(d.prompt, 400);
      return true;
    }

    case "turn.finished": {
      session.turnActive = false;
      const reason = d.reason || "completed";
      if (d.message) session.lastMessage = clip(d.message, 400);
      if (reason === "error") {
        session.phase = "error";
        session.lastError = clip(d.message || d.error || "turn failed", 300);
        setAttention(session, { kind: "error", summary: session.lastError, resolvable: false }, event.at);
      } else {
        session.phase = reason === "completed" ? "done" : "idle";
        clearAttention(session, ["question", "stalled", "approval"]);
      }
      session.activity = null;
      closeOpenTools(session, event.at, reason);
      return true;
    }

    case "message.user": {
      if (d.text) {
        session.lastUserMessage = clip(d.text, 400);
        if (!session.title || session.title === session.nativeId) session.title = clip(d.text, 60);
      }
      return true;
    }

    case "message.assistant": {
      if (d.text) session.lastMessage = clip(d.text, 400);
      if (session.turnActive && !openTool(session)) session.phase = "thinking";
      return true;
    }

    case "tool.started": {
      session.presence = "online";
      session.provenance.stale = false;
      const id = String(d.id || `${session.nativeId}:${session.tools.length}`);
      const name = String(d.name || "tool");
      const tool = {
        id,
        name,
        input: clip(d.input, 200),
        target: clip(d.target, 160),
        category: d.category || categorizeTool(name),
        status: "running",
        startedAt: event.at || nowISO(),
        endedAt: null,
        durationMs: null,
        response: "",
        longRunning: isLongTool(name),
      };
      session.tools.push(tool);
      session.phase = "acting";
      session.metrics.toolCalls += 1;
      session.activity = {
        tool: name,
        target: tool.target || "",
        summary: tool.input || tool.target || "",
        startedAt: tool.startedAt,
      };
      if (d.isQuestion) {
        setAttention(
          session,
          { kind: "question", summary: tool.input || `工具 ${name} 需要你回答`, resolvable: false, toolId: id },
          event.at,
        );
      }
      return true;
    }

    case "tool.finished": {
      session.presence = "online";
      session.provenance.stale = false;
      const id = String(d.id || "");
      const idx = [...session.tools].reverse().findIndex((t) => t.id === id);
      if (idx < 0) return false;
      const tool = session.tools[session.tools.length - 1 - idx];
      const ok = d.ok !== false;
      tool.status = ok ? "ok" : "error";
      tool.endedAt = event.at || nowISO();
      tool.durationMs = Number.isFinite(d.durationMs) ? d.durationMs : null;
      tool.response = clip(d.response || d.error || "", 240);
      if (tool.durationMs) session.metrics.toolMs += tool.durationMs;
      if (!ok) session.lastError = tool.response || `${tool.name} 失败`;
      if (!openTool(session)) session.phase = session.turnActive ? "thinking" : session.phase;
      if (!openTool(session)) session.activity = null;
      clearObservedApproval(session, id);
      if (session.attention?.kind === "stalled" && session.attention.toolId === id) {
        clearAttention(session, ["stalled"]);
      }
      return true;
    }

    case "subagent.started": {
      const id = String(d.id || "subagent");
      const existing = session.subagents.find((s) => s.id === id);
      if (existing) {
        existing.status = "working";
        existing.startedAt = event.at;
      } else {
        session.subagents.push({
          id,
          type: d.type || "subagent",
          status: "working",
          startedAt: event.at || nowISO(),
          endedAt: null,
          lastMessage: "",
        });
      }
      return true;
    }

    case "subagent.finished": {
      const id = String(d.id || "subagent");
      const sub = session.subagents.find((s) => s.id === id);
      if (!sub) {
        session.subagents.push({
          id,
          type: d.type || "subagent",
          status: "done",
          startedAt: event.at || nowISO(),
          endedAt: event.at || nowISO(),
          lastMessage: clip(d.message, 200),
        });
        return true;
      }
      sub.status = d.ok === false ? "error" : "done";
      sub.endedAt = event.at || nowISO();
      sub.lastMessage = clip(d.message, 200);
      return true;
    }

    case "todo.updated": {
      const total = Number(d.total) || 0;
      if (!total) return false;
      session.progress = {
        completed: Number(d.completed) || 0,
        total,
        label: d.label ? clip(d.label, 80) : undefined,
      };
      return true;
    }

    case "phase.set": {
      // 给「只能拿到粗状态」的 provider 用：dafeiyu 的 state、Gemini presence 等。
      if (d.phase) session.phase = d.phase;
      if (d.turnActive !== undefined) session.turnActive = !!d.turnActive;
      if (d.presence) session.presence = d.presence;
      if (d.clearActivity) session.activity = null;
      if (event.historical) {
        session.presence = "unknown";
        session.provenance.confidence = "inferred";
        closeOpenTools(session, event.at, "completed");
      }
      if (d.activity) {
        session.activity = {
          tool: d.activity.tool || "",
          target: d.activity.target || "",
          summary: clip(d.activity.summary || "", 160),
          startedAt: d.activity.startedAt || event.at || nowISO(),
        };
      }
      return true;
    }

    case "metric.updated": {
      const m = session.metrics;
      if (Number.isFinite(d.toolCalls)) m.toolCalls = Math.max(m.toolCalls, d.toolCalls);
      if (Number.isFinite(d.turns)) m.turns = Math.max(m.turns, d.turns);
      if (Number.isFinite(d.tokensIn)) m.tokensIn = Math.max(m.tokensIn, d.tokensIn);
      if (Number.isFinite(d.tokensOut)) m.tokensOut = Math.max(m.tokensOut, d.tokensOut);
      if (Number.isFinite(d.llmMs)) m.llmMs = Math.max(m.llmMs, d.llmMs);
      if (Number.isFinite(d.toolMs)) m.toolMs = Math.max(m.toolMs, d.toolMs);
      return true;
    }

    case "attention.set": {
      return setAttention(
        session,
        {
          kind: d.kind || "question",
          summary: clip(d.summary || d.message, 200),
          resolvable: d.resolvable === true,
          id: d.id || null,
          toolId: d.toolId || (d.kind === "approval" && !d.resolvable && session.provider === "claude" ? openTool(session)?.id : null) || null,
          risk: d.risk || null,
        },
        event.at,
      );
    }

    case "attention.clear": {
      return clearAttention(session, d.kinds || null);
    }

    case "heartbeat":
      if (d.presence) session.presence = d.presence;
      return true;

    default:
      return false;
  }
}

export function categorizeTool(name) {
  const v = String(name || "").toLowerCase();
  if (/search|grep|glob|find|web|fetch|read/.test(v)) return "search";
  if (/write|edit|patch|apply|create|move|delete|notebook/.test(v)) return "edit";
  if (/test|check|lint|verify|build/.test(v)) return "verify";
  if (/bash|shell|exec|command|terminal|pwsh|powershell|run/.test(v)) return "command";
  if (/agent|task|spawn|subagent|delegate/.test(v)) return "dispatch";
  return "other";
}

// 卡住推断：有正在跑的工具、超过阈值、且当前没有更高优先级的注意力。
export function stalledAttention(session, nowMs, { stalledMs = 90000, longToolMs = 300000 } = {}) {
  if (session.presence === "offline" || session.phase === "done" || session.phase === "error") return null;
  if (session.attention && session.attention.kind !== "stalled") return null;
  const tool = openTool(session);
  if (!tool) return null;
  const started = Date.parse(tool.startedAt || session.updatedAt);
  if (!Number.isFinite(started)) return null;
  const limit = tool.longRunning ? longToolMs : stalledMs;
  const age = nowMs - started;
  if (age < limit) return null;
  return {
    kind: "stalled",
    since: tool.startedAt,
    summary: `${tool.name} 已运行 ${Math.round(age / 1000)}s，可能卡住`,
    resolvable: false,
    toolId: tool.id,
    inferred: true,
  };
}

export function attentionWeight(attention) {
  if (!attention) return -1;
  return ATTENTION_WEIGHT[attention.kind] ?? 0;
}

export function textForEvent(event, session) {
  const d = event?.data || {};
  switch (event?.type) {
    case "session.upsert":
      return d.detail ? clip(d.detail, 120) : "发现会话";
    case "turn.started":
      return d.prompt ? `开始本轮：${clip(d.prompt, 80)}` : "开始本轮";
    case "turn.finished":
      return `本轮结束：${d.reason || "completed"}`;
    case "tool.started":
      return `${d.name || "tool"} ${clip(d.input || d.target || "", 90)}`;
    case "tool.finished":
      return `${d.name || session?.activity?.tool || "tool"} ${d.ok === false ? "失败" : "完成"}`;
    case "subagent.started":
      return `子 agent 启动：${d.type || d.id || ""}`;
    case "subagent.finished":
      return `子 agent 结束：${d.type || d.id || ""}`;
    case "attention.set":
      return `需要你：${clip(d.summary || d.message, 100)}`;
    case "attention.clear":
      return "提醒已解除";
    case "phase.set": {
      if (d.clearActivity || d.phase === "idle") return "空闲";
      if (d.activity) return `${d.activity.tool || "活动"} ${clip(d.activity.summary || "", 80)}`.trim();
      return d.phase ? `状态：${d.phase}` : "";
    }    case "session.ended":
      return `会话结束${d.reason ? `（${d.reason}）` : ""}`;
    case "message.assistant":
      return `回复：${clip(d.text, 90)}`;
    case "message.user":
      return `指令：${clip(d.text, 90)}`;
    case "todo.updated":
      return `进度 ${d.completed || 0}/${d.total || 0}`;
    case "presence.changed":
      return d.presence === "offline" ? "已离线" : "已上线";
    default:
      return "";
  }
}
