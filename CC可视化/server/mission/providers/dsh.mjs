// DSH 适配器（P0 只读优先）：
//   1) 订阅已安装的 dsh-dafeiyu SSE（/plugins/dsh-dafeiyu/events）拿实时粗状态；
//   2) 提供 /ingest/dsh 入口，接收自建 bridge 插件推送的全量 session/event。
// 控制面（sessionController）留到 P2，这里不伪造任何控制能力。
import http from "node:http";
import https from "node:https";
import { clip, keyOf, makeEvent, nowISO } from "../core.mjs";
import { createLocalSessionReader, defaultDshHome } from "./local-sessions.mjs";

export function resolveDshUrl(env = process.env) {
  return (
    env.CC_VIZ_DSH_URL ||
    env.DSH_WEB_URL ||
    (env.DSH_WEB_PORT ? `http://127.0.0.1:${env.DSH_WEB_PORT}` : "") ||
    "http://127.0.0.1:58958"
  ).replace(/\/+$/, "");
}

function contentText(content) {
  if (!Array.isArray(content)) return typeof content === "string" ? content : "";
  return content
    .filter((c) => c?.type === "text" && c.text)
    .map((c) => c.text)
    .join("\n");
}

function progressOf(todos) {
  if (!Array.isArray(todos) || !todos.length) return null;
  const completed = todos.filter((t) => ["completed", "complete", "done"].includes(t?.status)).length;
  const current = todos.find((t) => t?.status === "in_progress") || todos.find((t) => t?.status === "pending");
  return { completed, total: todos.length, label: clip(current?.content || "", 80) };
}

function dshStateEvents(state, msg, key) {
  const s = String(state || "").toUpperCase();
  const summary = clip(msg.message || msg.stage || msg.detail || "", 180);
  switch (s) {
    case "IDLE":
      return [
        { sessionKey: key, type: "phase.set", data: { phase: "idle", turnActive: false, clearActivity: true } },
        { sessionKey: key, type: "attention.clear", data: { kinds: ["question", "stalled", "approval"] } },
      ];
    case "THINKING":
      return [{ sessionKey: key, type: "phase.set", data: { phase: "thinking", turnActive: true, clearActivity: true } }];
    case "WORKING":
      return [
        {
          sessionKey: key,
          type: "phase.set",
          data: {
            phase: "acting",
            turnActive: true,
            activity: { tool: msg.toolName || msg.activity || "tool", summary, target: "" },
          },
        },
      ];
    case "WAITING":
      return [{ sessionKey: key, type: "attention.set", data: { kind: "question", summary: summary || "等待确认", resolvable: false } }];
    case "SUCCESS":
      return [
        { sessionKey: key, type: "phase.set", data: { phase: "done", turnActive: false, clearActivity: true } },
        { sessionKey: key, type: "attention.clear", data: { kinds: ["question", "stalled", "approval"] } },
      ];
    case "ERROR":
      return [{ sessionKey: key, type: "attention.set", data: { kind: "error", summary: summary || "DSH 报错", resolvable: false } }];
    case "DISCONNECTED":
      return [{ sessionKey: key, type: "presence.changed", data: { presence: "offline" } }];
    default:
      return [];
  }
}

function dafeiyuTask(task) {
  const sid = task?.sessionId;
  if (!sid) return [];
  const key = keyOf("dsh", sid);
  const out = [
    {
      sessionKey: key,
      type: "session.upsert",
      data: {
        nativeId: sid,
        title: task.project || task.task || sid,
        detail: task.detail || "",
        source: "event-bus",
        confidence: "exact",
        presence: "online",
      },
    },
  ];
  const progress = progressOf(task.todos);
  if (progress || task.progress) {
    out.push({
      sessionKey: key,
      type: "todo.updated",
      data: {
        completed: task.progress?.completed ?? progress?.completed ?? 0,
        total: task.progress?.total ?? progress?.total ?? 0,
        label: task.task || progress?.label || "",
      },
    });
  }
  out.push(...dshStateEvents(task.state, task, key));
  return out;
}

// dafeiyu SSE 消息 → Mission Control 事件（纯函数，便于测试）。
export function dafeiyuMessagesToEvents(msg) {
  if (!msg || typeof msg !== "object") return [];
  const at = typeof msg.timestamp === "number" ? new Date(msg.timestamp).toISOString() : nowISO();
  switch (msg.kind) {
    case "state": {
      const sid = msg.sessionId;
      if (!sid) return [];
      const key = keyOf("dsh", sid);
      const out = [
        {
          sessionKey: key,
          type: "session.upsert",
          data: {
            nativeId: sid,
            title: msg.project || msg.task || sid,
            detail: msg.detail || msg.stage || "",
            source: "event-bus",
            confidence: "exact",
            presence: "online",
          },
        },
      ];
      if (msg.progress?.total) {
        out.push({
          sessionKey: key,
          type: "todo.updated",
          data: { completed: msg.progress.completed || 0, total: msg.progress.total, label: msg.task || "" },
        });
      }
      out.push(...dshStateEvents(msg.state, msg, key));
      return out.map((e) => ({ ...e, at }));
    }
    case "task": {
      return dafeiyuTask(msg).map((e) => ({ ...e, at }));
    }
    case "tasks": {
      const list = Array.isArray(msg.tasks) ? msg.tasks : [];
      return list.flatMap((t) => dafeiyuTask(t)).map((e) => ({ ...e, at }));
    }
    default:
      return [];
  }
}

// DSH session/event（自建 bridge 插件推送）→ Mission Control 事件。
export function bridgeSessionUpsert(session) {
  const sid = session?.id || session?.sessionId || session?.header?.id;
  if (!sid) return null;
  const key = keyOf("dsh", sid);
  const parentId = session.parentId || session.header?.parentId || null;
  const delegation = Number(session.delegationDepth ?? session.header?.delegationDepth ?? 0);
  return {
    sessionKey: key,
    type: "session.upsert",
    data: {
      nativeId: sid,
      cwd: session.cwd || session.header?.cwd || "",
      title: session.title || session.name || session.header?.title || "",
      source: "event-bus",
      confidence: "exact",
      presence: "online",
      subagent: delegation > 0 || session.origin === "subagent" || session.header?.origin === "subagent",
      parentKey: parentId ? keyOf("dsh", parentId) : null,
    },
  };
}

export function bridgePayloadToEvents(payload) {
  if (!payload || typeof payload !== "object") return [];
  if (payload.kind === "batch" && Array.isArray(payload.items)) {
    return payload.items.flatMap((item) => bridgePayloadToEvents(item));
  }
  const at = payload.event?.time ? new Date(payload.event.time).toISOString() : nowISO();
  if (Array.isArray(payload.sessions)) {
    return payload.sessions
      .map((s) => bridgeSessionUpsert(s))
      .filter(Boolean)
      .map((e) => ({ ...e, at }));
  }
  const sid = payload.session?.id || payload.sessionId || payload.event?.sessionId;
  if (!sid) return [];
  const key = keyOf("dsh", sid);
  const out = [];
  const upsert = bridgeSessionUpsert(payload.session || { id: sid });
  if (upsert) out.push(upsert);
  const ev = payload.event;
  if (!ev || typeof ev.type !== "string") return out.map((e) => ({ ...e, at }));
  const d = ev.data || {};
  switch (ev.type) {
    case "user/message":
      out.push({ sessionKey: key, type: "message.user", data: { text: clip(contentText(d.content), 400) } });
      break;
    case "assistant/message":
      out.push({ sessionKey: key, type: "message.assistant", data: { text: clip(contentText(d.message?.content) || d.text, 400) } });
      break;
    case "turn/start":
      out.push({ sessionKey: key, type: "turn.started", data: { turnId: d.turn || null } });
      break;
    case "turn/end":
      out.push({
        sessionKey: key,
        type: "turn.finished",
        data: { reason: d.reason?.kind || d.reason || "completed", message: clip(d.message, 300) },
      });
      break;
    case "step/start":
      out.push({ sessionKey: key, type: "phase.set", data: { phase: "thinking", turnActive: true, clearActivity: true } });
      break;
    case "tool/call":
      out.push({
        sessionKey: key,
        type: "tool.started",
        data: { id: d.callId, name: d.name || "tool", input: clip(d.arguments, 180) },
      });
      break;
    case "tool/result":
      out.push({
        sessionKey: key,
        type: "tool.finished",
        data: {
          id: d.toolCallId || d.message?.toolCallId,
          ok: d.message?.isError !== true,
          response: clip(contentText(d.message?.content), 180),
        },
      });
      break;
    case "todo/write": {
      const progress = progressOf(d.todos);
      if (progress) {
        out.push({
          sessionKey: key,
          type: "todo.updated",
          data: { completed: progress.completed, total: progress.total, label: progress.label },
        });
      }
      break;
    }
    case "session/title":
      if (d.title) out.push({ sessionKey: key, type: "session.upsert", data: { title: clip(d.title, 120) } });
      break;
    case "approval/asked":
      out.push({
        sessionKey: key,
        type: "attention.set",
        data: { kind: "approval", summary: `${d.toolName || "工具"} 等待审批`, resolvable: false, risk: "write" },
      });
      break;
    case "approval/decided":
      out.push({ sessionKey: key, type: "attention.clear", data: { kinds: ["approval"] } });
      break;
    case "model/selection":
      if (d.model || d.name) out.push({ sessionKey: key, type: "session.upsert", data: { model: d.model || d.name } });
      break;
    case "session/disposed":
      out.push({ sessionKey: key, type: "session.ended", data: { reason: "disposed" } });
      break;
    default:
      out.push({ sessionKey: key, type: "heartbeat", data: {} });
  }
  return out.map((e) => ({ ...e, at }));
}

function getJson(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const mod = url.startsWith("https:") ? https : http;
      const req = mod.get(url, { timeout: timeoutMs, headers: { accept: "application/json" } }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (body += c));
        res.on("end", () => done({ status: res.statusCode, body }));
      });
      req.on("timeout", () => {
        req.destroy();
        done({ status: 0, error: "timeout" });
      });
      req.on("error", (e) => done({ status: 0, error: e.message }));
    } catch (error) {
      done({ status: 0, error: String(error?.message || error) });
    }
  });
}

export function createDshAdapter({ emit, url = resolveDshUrl(), reconnectMs = 2000, maxReconnectMs = 30_000, root = defaultDshHome(), maxFiles = 200, maxAgeDays = 30 } = {}) {
  const local = createLocalSessionReader({ provider: "dsh", emit, home: root, maxFiles, maxAgeDays });
  let started = false;
  let req = null;
  let reconnectTimer = null;
  let backoff = reconnectMs;
  let connected = false;
  let lastError = null;
  let lastMessageAt = null;
  let balance = null;
  let knownSessions = new Set();

  function send(events, sourceAt) {
    for (const e of events) {
      emit(makeEvent("dsh", e.sessionKey, e.type, e.data, e.at || sourceAt || nowISO()));
    }
  }

  function handleDafeiyu(msg) {
    lastMessageAt = nowISO();
    if (msg?.kind === "balance") {
      balance = msg;
      return;
    }
    if (msg?.kind === "tasks") {
      const active = new Set();
      for (const task of msg.tasks || []) {
        if (task?.sessionId) active.add(keyOf("dsh", task.sessionId));
      }
      for (const key of knownSessions) {
        if (!active.has(key)) {
          send([
            { sessionKey: key, type: "phase.set", data: { phase: "idle", turnActive: false, clearActivity: true } },
          ]);
        }
      }
      for (const key of active) knownSessions.add(key);
      const events = dafeiyuMessagesToEvents(msg);
      send(events);
      return;
    }
    const events = dafeiyuMessagesToEvents(msg);
    for (const e of events) if (e.type === "session.upsert") knownSessions.add(e.sessionKey);
    send(events);
  }

  function ingestBridge(payload) {
    const events = bridgePayloadToEvents(payload);
    for (const e of events) if (e.type === "session.upsert") knownSessions.add(e.sessionKey);
    send(events);
    return events.length;
  }

  function scheduleReconnect() {
    if (!started || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      backoff = Math.min(backoff * 2, maxReconnectMs);
      connect();
    }, backoff);
    reconnectTimer.unref?.();
  }

  function connect() {
    if (!started || req) return;
    const target = `${url}/plugins/dsh-dafeiyu/events`;
    let parsed;
    try {
      parsed = new URL(target);
    } catch (error) {
      lastError = `bad url: ${error?.message || error}`;
      return;
    }
    const mod = parsed.protocol === "https:" ? https : http;
    try {
      req = mod.get(target, { headers: { accept: "text/event-stream" } }, (res) => {
        if (res.statusCode !== 200) {
          lastError = `HTTP ${res.statusCode}`;
          res.resume();
          req = null;
          scheduleReconnect();
          return;
        }
        connected = true;
        lastError = null;
        backoff = reconnectMs;
        res.setEncoding("utf8");
        let buffer = "";
        res.on("data", (chunk) => {
          buffer += chunk;
          let idx;
          while ((idx = buffer.indexOf("\n\n")) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            for (const line of block.split("\n")) {
              if (!line.startsWith("data:")) continue;
              const raw = line.slice(5).trim();
              if (!raw) continue;
              try {
                handleDafeiyu(JSON.parse(raw));
              } catch {
                /* 单条坏消息忽略 */
              }
            }
          }
        });
        res.on("end", () => {
          connected = false;
          req = null;
          scheduleReconnect();
        });
      });
      req.on("error", (error) => {
        connected = false;
        lastError = String(error?.message || error);
        req = null;
        scheduleReconnect();
      });
    } catch (error) {
      lastError = String(error?.message || error);
      req = null;
      scheduleReconnect();
    }
  }

  function start() {
    if (started) return;
    started = true;
    local.start();
    connect();
  }

  function stop() {
    started = false;
    local.stop();
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    try {
      req?.destroy();
    } catch {
      /* ignore */
    }
    req = null;
    connected = false;
  }

  async function probe() {
    const res = await getJson(`${url}/plugins/dsh-dafeiyu/config`);
    if (res.status === 200) {
      return {
        id: "dsh",
        status: connected ? "connected" : "available",
        detail: `近 ${maxAgeDays} 天 ${local.count} 个本地会话（最多 ${maxFiles}）· dafeiyu SSE${connected ? " 已连接" : " 待连接"}`,
        lastEventAt: lastMessageAt,
        version: "dafeiyu",
      };
    }
    return {
      id: "dsh",
      status: local.count ? "available" : res.status ? "error" : "not_found",
      detail: `近 ${maxAgeDays} 天 ${local.count} 个本地会话（最多 ${maxFiles}）· ${res.error ? "实时事件未连接" : `dafeiyu HTTP ${res.status}`}${local.error ? ` · ${local.error}` : ""}`,
      lastEventAt: lastMessageAt,
    };
  }

  return {
    id: "dsh",
    start,
    stop,
    probe,
    scanOnce: local.scanOnce,
    ingestBridge,
    get url() {
      return url;
    },
    get connected() {
      return connected;
    },
    get lastError() {
      return lastError;
    },
    get balance() {
      return balance;
    },
    capabilities: { prompt: false, approve: false, stop: false, focus: false, resume: false, open: true },
  };
}
