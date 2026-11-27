// Claude Code 适配器：把 hook payload 翻译成 Mission Control 事件。
// 只读观测；Managed 会话的审批仍走 server.mjs 的 approvals 通道，这里只负责状态与注意力。
import { clip, keyOf, makeEvent, nowISO, workspaceOf } from "../core.mjs";
import { createLocalSessionReader, defaultClaudeHome } from "./local-sessions.mjs";

const FILE_TOOLS = new Set(["Read", "Write", "Edit", "NotebookEdit"]);
const DIR_TOOLS = new Set(["Glob", "Grep"]);
const SPAWN_TOOLS = new Set(["Agent", "Task"]);
const QUESTION_TOOL_RE = /(^|[^a-z])(ask|question|elicit)([^a-z]|$)/i;

export function summarizeHookInput(toolName, input) {
  if (!input || typeof input !== "object") return { input: "", target: "" };
  const pick = (...keys) => {
    for (const k of keys) if (input[k] != null && input[k] !== "") return String(input[k]);
    return "";
  };
  if (FILE_TOOLS.has(toolName)) {
    const p = pick("file_path", "notebook_path");
    return { input: p, target: p };
  }
  if (DIR_TOOLS.has(toolName)) {
    const p = pick("pattern");
    return { input: p, target: pick("path", "glob") };
  }
  if (toolName === "Bash" || toolName === "PowerShell" || toolName === "BashOutput") {
    const c = pick("command", "description");
    return { input: c, target: c.split("\n")[0] };
  }
  if (SPAWN_TOOLS.has(toolName)) {
    const t = pick("subagent_type");
    const d = pick("description", "prompt");
    return { input: [t, d].filter(Boolean).join(" · "), target: t };
  }
  if (toolName === "WebFetch" || toolName === "WebSearch") {
    const u = pick("url", "query", "prompt");
    return { input: u, target: u };
  }
  for (const v of Object.values(input)) {
    if (typeof v === "string" && v.trim()) return { input: v, target: v };
  }
  return { input: "", target: "" };
}

export function isQuestionTool(name) {
  return QUESTION_TOOL_RE.test(String(name || ""));
}

// Notification 的 matcher 在不同版本可能落在不同字段，全部兜住。
function notificationKind(payload) {
  const raw = [
    payload?.notification_type,
    payload?.notificationType,
    payload?.type,
    payload?.matcher,
    payload?.message,
  ]
    .filter((v) => typeof v === "string" && v)
    .join(" ");
  return raw.toLowerCase();
}

export function claudeNotificationToEvent(payload) {
  const kind = notificationKind(payload);
  const message = clip(payload?.message || payload?.title || "", 180);
  if (/permission/.test(kind)) {
    return {
      type: "attention.set",
      data: {
        kind: "approval",
        summary: message || "等待权限确认（在终端或 Claude 界面处理）",
        resolvable: false,
        risk: "write",
      },
    };
  }
  if (/idle/.test(kind)) {
    return { type: "attention.set", data: { kind: "question", summary: message || "空闲等待你的输入", resolvable: false } };
  }
  if (/needs[_\- ]?input|agent_needs_input/.test(kind)) {
    return { type: "attention.set", data: { kind: "question", summary: message || "agent 需要你回答", resolvable: false } };
  }
  if (/quota|rate[_\- ]?limit/.test(kind)) {
    return { type: "attention.set", data: { kind: "quota", summary: message || "额度/限流提醒", resolvable: false } };
  }
  if (/completed|agent_completed/.test(kind)) {
    return { type: "attention.clear", data: { kinds: ["question", "stalled"] } };
  }
  return null;
}

export function createClaudeAdapter({ emit, capabilityOverrides = {}, root = defaultClaudeHome(), maxFiles = 200, maxAgeDays = 30 } = {}) {
  const known = new Map(); // sessionId -> { cwd }
  const local = createLocalSessionReader({ provider: "claude", emit, home: root, maxFiles, maxAgeDays });

  function send(type, payload, data) {
    const sid = payload?.session_id;
    if (!sid) return null;
    const event = makeEvent("claude", keyOf("claude", sid), type, data, payload.timestamp || nowISO());
    emit(event);
    return event;
  }

  function handle(payload) {
    if (!payload || typeof payload !== "object") return;
    const sid = payload.session_id;
    if (!sid) return;
    const ev = payload.hook_event_name || payload.hookEventName || "Unknown";

    // Existing sessions may never emit SessionStart after the dashboard starts.
    if (ev !== "SessionStart" && payload.cwd && known.get(sid)?.cwd !== payload.cwd) {
      known.set(sid, { cwd: payload.cwd });
      send("session.upsert", payload, { nativeId: sid, cwd: payload.cwd, source: "hook", confidence: "exact" });
    }

    switch (ev) {
      case "SessionStart": {
        if (payload.cwd) known.set(sid, { cwd: payload.cwd });
        send("session.upsert", payload, {
          nativeId: sid,
          cwd: payload.cwd,
          title: payload.session_title || "",
          model: payload.model || null,
          source: "hook",
          confidence: "exact",
          presence: "online",
          detail: `来源 ${payload.source || "startup"}`,
          capabilities: { approve: true, ...capabilityOverrides },
        });
        break;
      }
      case "UserPromptSubmit": {
        send("message.user", payload, { text: clip(payload.prompt, 400) });
        send("turn.started", payload, { prompt: clip(payload.prompt, 200) });
        break;
      }
      case "PreToolUse": {
        const summary = summarizeHookInput(payload.tool_name, payload.tool_input);
        send("tool.started", payload, {
          id: payload.tool_use_id,
          name: payload.tool_name,
          input: summary.target || summary.input,
          target: summary.target,
          isQuestion: isQuestionTool(payload.tool_name),
        });
        break;
      }
      case "PostToolUse": {
        send("tool.finished", payload, {
          id: payload.tool_use_id,
          name: payload.tool_name,
          ok: true,
          durationMs: Number.isFinite(payload.duration_ms) ? payload.duration_ms : null,
          response: clip(payload.tool_response, 200),
        });
        break;
      }
      case "PostToolUseFailure": {
        send("tool.finished", payload, {
          id: payload.tool_use_id,
          name: payload.tool_name,
          ok: false,
          error: clip(payload.error || payload.tool_response, 200),
        });
        break;
      }
      case "SubagentStart": {
        send("subagent.started", payload, { id: payload.agent_id, type: payload.agent_type });
        break;
      }
      case "SubagentStop": {
        send("subagent.finished", payload, {
          id: payload.agent_id,
          type: payload.agent_type,
          message: clip(payload.last_assistant_message, 200),
        });
        break;
      }
      case "Stop": {
        send("turn.finished", payload, { reason: "completed", message: clip(payload.last_assistant_message, 400) });
        break;
      }
      case "StopFailure": {
        send("turn.finished", payload, {
          reason: "error",
          message: clip(payload.error_type || payload.error || "StopFailure", 200),
        });
        break;
      }
      case "Notification": {
        const mapped = claudeNotificationToEvent(payload);
        if (mapped) send(mapped.type, payload, mapped.data);
        else send("heartbeat", payload, {});
        break;
      }
      case "PermissionRequest": {
        send("attention.set", payload, {
          kind: "approval",
          summary: `${payload.tool_name || "工具"} 需要权限：${clip(payload.tool_input, 120)}`,
          resolvable: false,
          risk: "write",
        });
        break;
      }
      case "SessionEnd": {
        send("session.ended", payload, { reason: payload.reason || "other" });
        known.delete(sid);
        break;
      }
      default:
        send("heartbeat", payload, {});
    }
  }

  async function probe() {
    return {
      id: "claude",
      status: "available",
      detail: `近 ${maxAgeDays} 天 ${local.count} 个本地会话（最多 ${maxFiles}）· ${known.size} 个会话收到 hook${local.error ? ` · ${local.error}` : ""}`,
    };
  }

  return {
    id: "claude",
    start: local.start,
    stop: local.stop,
    scanOnce: local.scanOnce,
    handle,
    probe,
    workspaceOf,
    sessions: () => [...known.keys()],
    capabilities: { prompt: false, approve: true, stop: false, focus: false, resume: false, open: false },
  };
}
