// Codex 适配器（P0 只读）：扫描并增量 tail ~/.codex/sessions 的 rollout JSONL。
// 不控制任何进程；只把 task/tool/token/message 事件翻译成 Mission Control 事件。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { clip, keyOf, makeEvent, nowISO } from "../core.mjs";
import { digest, readRange, boundedJsonlRecords } from "./local-sessions.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const QUESTION_TOOL_RE = /request_user_input|ask_user|user_question/i;

export function defaultCodexSessionsRoot() {
  const home = process.env.CC_VIZ_CODEX_HOME || path.join(os.homedir(), ".codex");
  return path.join(home, "sessions");
}

export function isQuestionTool(name) {
  return QUESTION_TOOL_RE.test(String(name || ""));
}

export function messageText(payload) {
  const content = payload?.content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (typeof c === "string" ? c : c?.text || ""))
      .filter(Boolean)
      .join("\n");
  }
  if (typeof content === "string") return content;
  return "";
}

export function summarizeArgs(name, raw) {
  let parsed = null;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  } else if (raw && typeof raw === "object") {
    parsed = raw;
  }
  if (parsed && typeof parsed === "object") {
    const q = parsed.questions?.[0]?.title || parsed.questions?.[0]?.question;
    if (q) return clip(q, 160);
    for (const k of ["cmd", "command", "query", "search_query", "file_path", "path", "workdir", "description", "title", "content"]) {
      const v = parsed[k];
      if (typeof v === "string" && v) return clip(v, 160);
      if (Array.isArray(v) && v.length) return clip(v.join(" "), 160);
    }
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    // custom_tool_call 的 input 常常是一段 JS，直接截断展示。
    return clip(trimmed, 160);
  }
  return "";
}

function summarizeOutput(output) {
  if (output == null) return "";
  if (typeof output === "string") return clip(output, 200);
  if (Array.isArray(output)) {
    return clip(
      output
        .map((o) => (typeof o === "string" ? o : o?.text || ""))
        .filter(Boolean)
        .join(" "),
      200,
    );
  }
  return clip(output, 200);
}

function metricEvent(usage) {
  if (!usage) return null;
  return {
    type: "metric.updated",
    data: {
      tokensIn: Number(usage.input_tokens) || 0,
      tokensOut: Number(usage.output_tokens) || 0,
    },
  };
}

export function extractSessionMeta(firstLine, filePath = "") {
  let rec = null;
  try {
    rec = JSON.parse(firstLine);
  } catch {
    rec = null;
  }
  const p = rec?.type === "session_meta" ? rec.payload || {} : {};
  const fallbackId = path
    .basename(String(filePath))
    .replace(/^rollout-/, "")
    .replace(/\.jsonl$/, "");
  const id = p.id || p.session_id || fallbackId;
  const parentThread = p.parent_thread_id && p.parent_thread_id !== id ? p.parent_thread_id : null;
  const threadSource = p.thread_source || p.originator || "";
  const subagent = !!p.source?.subagent || /^subagent(?::|$)/i.test(String(threadSource));
  const cwd = p.cwd || "";
  return {
    id,
    sessionId: p.session_id || null,
    parentKey: parentThread ? keyOf("codex", parentThread) : null,
    parentThreadId: parentThread,
    cwd,
    title: titleFromFile(filePath, cwd),
    model: p.model || p.model_provider || null,
    originator: p.originator || "",
    cliVersion: p.cli_version || "",
    threadSource,
    subagent,
    filePath,
    createdAt: rec?.timestamp || p.timestamp || null,
  };
}

// rollout 文件名里有时间戳；没有会话标题时用它给卡片一个可读名字。
export function titleFromFile(filePath, cwd = "") {
  const name = path.basename(String(filePath));
  const m = /rollout-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name);
  const project = baseName(cwd) || "Codex";
  if (!m) return project;
  return `${project} · ${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

function baseName(p) {
  const segs = String(p || "").split(/[\\/]+/).filter(Boolean);
  return segs[segs.length - 1] || "";
}

export function sessionMetaEvents(meta) {
  return [
    {
      type: "session.upsert",
      data: {
        nativeId: meta.id,
        cwd: meta.cwd,
        ...(meta.workspace ? { workspace: meta.workspace } : {}),
        title: meta.title || "",
        model: meta.model || null,
        source: "log",
        confidence: meta.workspace?.pathStatus === "incomplete" ? "inferred" : "exact",
        presence: "unknown",
        parentKey: meta.parentKey,
        subagent: meta.subagent,
        detail: [meta.originator, meta.cliVersion, meta.workspace?.pathStatus === "incomplete" ? "当前路径未核验：最近 8 MiB 未找到工作区上下文" : ""].filter(Boolean).join(" ").trim(),
      },
    },
  ];
}

// 纯函数：Codex rollout 记录 → Mission Control 事件（不含 sessionKey，由适配器补）。
export function codexEventsFor(meta, rec) {
  const p = rec?.payload || {};
  const out = [];
  switch (rec?.type) {
    case "turn_context": {
      if (p.model) out.push({ type: "session.upsert", data: { model: p.model } });
      if (p.cwd && p.cwd !== meta.cwd) {
        out.push({
          type: "session.upsert",
          data: { cwd: p.cwd, workspace: { pathStatus: "complete", pathSource: "turn_context" }, source: "log", confidence: "exact", detail: `sandbox ${p.sandbox_policy?.type || ""}`.trim() },
        });
      }
      break;
    }
    case "token_usage_record": {
      const m = metricEvent(p.usage);
      if (m) out.push(m);
      break;
    }
    case "event_msg": {
      switch (p.type) {
        case "task_started":
          out.push({ type: "turn.started", data: { turnId: p.turn_id || null } });
          break;
        case "task_complete":
          out.push({
            type: "turn.finished",
            data: { reason: "completed", message: clip(p.last_agent_message, 400), turnId: p.turn_id || null },
          });
          break;
        case "turn_aborted":
          out.push({
            type: "turn.finished",
            data: { reason: "aborted", message: clip(p.reason || p.error || "", 200) },
          });
          break;
        case "token_count": {
          const m = metricEvent(p.info?.total_token_usage);
          if (m) out.push(m);
          break;
        }
        default:
          break;
      }
      break;
    }
    case "response_item": {
      switch (p.type) {
        case "message": {
          const text = messageText(p);
          if (p.role === "user" && text) out.push({ type: "message.user", data: { text: clip(text, 400) } });
          else if (p.role === "assistant" && text) out.push({ type: "message.assistant", data: { text: clip(text, 400) } });
          break;
        }
        case "agent_message": {
          const text = messageText(p);
          if (text) out.push({ type: "message.assistant", data: { text: clip(text, 400) } });
          break;
        }
        case "reasoning":
          out.push({ type: "heartbeat", data: {} });
          break;
        case "function_call": {
          const name = p.name || "function";
          const question = isQuestionTool(name);
          const summary = summarizeArgs(name, p.arguments);
          if (question) {
            out.push({
              type: "attention.set",
              data: { kind: "question", summary: summary || "Codex 在等你回答", resolvable: false },
            });
          }
          out.push({
            type: "tool.started",
            data: { id: p.call_id || p.id, name, input: summary, isQuestion: question },
          });
          break;
        }
        case "custom_tool_call": {
          out.push({
            type: "tool.started",
            data: { id: p.call_id || p.id, name: p.name || "tool", input: clip(p.input, 180) },
          });
          break;
        }
        case "function_call_output":
        case "custom_tool_call_output":
        case "tool_search_output": {
          out.push({
            type: "tool.finished",
            data: { id: p.call_id || p.id, ok: !p.error, response: summarizeOutput(p.output) },
          });
          break;
        }
        case "tool_search_call": {
          out.push({
            type: "tool.started",
            data: { id: p.call_id || p.id, name: "tool_search", input: clip(p.query, 160) },
          });
          break;
        }
        default:
          break;
      }
      break;
    }
    default:
      break;
  }
  return out;
}

export function walkRollouts(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) {
        try {
          const st = fs.statSync(full);
          out.push({ file: full, size: st.size, mtime: st.mtimeMs });
        } catch {
          /* ignore */
        }
      }
    }
  }
  return out;
}

function readFirstLine(file, maxBytes = 2 * 1024 * 1024) {
  const buf = readRange(file, 0, Math.min(maxBytes, fs.statSync(file).size));
  const text = buf.toString("utf8");
  const nl = text.indexOf("\n");
  return nl >= 0 ? text.slice(0, nl) : text;
}

// Cwd changes can sit before a large tool result, outside the lifecycle tail.
// Search backwards independently and keep only the nearest path/model metadata.
export function recoverCurrentContext(file, size, { maxBytes = 8 * 1024 * 1024, chunkBytes = 256 * 1024 } = {}) {
  const minimum = Math.max(0, size - maxBytes);
  let cursor = size, suffix = Buffer.alloc(0), model = null;
  while (cursor > minimum) {
    const start = Math.max(minimum, cursor - chunkBytes);
    const body = Buffer.concat([readRange(file, start, cursor - start), suffix]);
    cursor = start;
    let end = body.length;
    suffix = Buffer.alloc(0);
    while (end > 0) {
      const newline = body.lastIndexOf(10, end - 1);
      if (newline < 0 && start > 0) { suffix = body.subarray(0, end); break; }
      const line = body.subarray(newline < 0 ? 0 : newline + 1, end);
      if (line.includes(Buffer.from('"turn_context"'))) {
        try {
          const record = JSON.parse(line.toString("utf8"));
          if (record.type === "turn_context") {
            const p = record.payload || {};
            if (!model && typeof p.model === "string") model = p.model;
            if (typeof p.cwd === "string" && p.cwd) return { cwd: p.cwd, model, at: record.timestamp || null, complete: true, found: true };
          }
        } catch { /* partially written or truncated record */ }
      }
      if (newline < 0) break;
      end = newline;
    }
  }
  return { cwd: null, model, at: null, complete: minimum === 0, found: false };
}

export function createCodexAdapter({
  emit,
  root = defaultCodexSessionsRoot(),
  maxFiles = 200,
  maxAgeDays = 30,
  tailBytes = 512 * 1024,
  pollMs = 2000,
  metadataBytes = 8 * 1024 * 1024,
  indexPath = path.join(path.dirname(root), "session_index.jsonl"),
} = {}) {
  const files = new Map(); // file -> {offset, carry, meta, lastMetric}
  let timer = null;
  let scanning = false;
  let lastScanAt = null;
  let lastResult = { fileCount: 0, newestAt: null };
  let titleIndexStamp = "";
  const titles = new Map();

  function refreshTitles() {
    try {
      const st = fs.statSync(indexPath);
      const stamp = `${st.size}:${st.mtimeMs}`;
      if (stamp === titleIndexStamp) return;
      titleIndexStamp = stamp;
      for (const r of boundedJsonlRecords(indexPath, st.size, 1024 * 1024)) {
        if (r.id && typeof r.thread_name === "string" && r.thread_name.trim()) titles.set(r.id, clip(r.thread_name, 120));
      }
    } catch { /* index is optional on CLI-only installs */ }
  }

  function handleLine(rec, line, lineOffset) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      return;
    }
    if (!obj || typeof obj !== "object") return;
    if (obj.type === "session_meta") return; // meta 已在文件首次发现时发出
    const events = codexEventsFor(rec.meta, obj);
    for (const [index, e] of events.entries()) {
      if (e.type === "session.upsert" && e.data.cwd && e.data.cwd === rec.meta.cwd) continue;
      if (e.type === "session.upsert" && e.data.cwd) rec.meta.cwd = e.data.cwd;
      if (e.type === "metric.updated") {
        const sig = JSON.stringify(e.data);
        if (sig === rec.lastMetric) continue;
        rec.lastMetric = sig;
      }
      const position = lineOffset * 32 + index + 1;
      emit({
        ...makeEvent("codex", keyOf("codex", rec.meta.id), e.type, e.data, obj.timestamp || rec.meta.createdAt || new Date(rec.mtime).toISOString()),
        id: `${rec.source}:${position}:${digest(line)}`,
        sourceCursor: { source: rec.source, position },
      });
    }
  }

  function processBuffer(rec, buffer, start, dropFirstPartial) {
    if (!buffer.length) return;
    const base = rec.carry.length ? rec.carryOffset : start;
    const body = Buffer.concat([rec.carry, buffer]);
    let offset = 0, next;
    while ((next = body.indexOf(10, offset)) >= 0) {
      const line = body.subarray(offset, next).toString("utf8");
      if (!dropFirstPartial && line.trim()) handleLine(rec, line, base + offset);
      dropFirstPartial = false;
      offset = next + 1;
    }
    rec.carry = body.subarray(offset);
    rec.carryOffset = base + offset;
  }

  function discover(fileInfo) {
    const firstLine = readFirstLine(fileInfo.file);
    const meta = extractSessionMeta(firstLine, fileInfo.file);
    const initialPath = meta.cwd;
    const context = recoverCurrentContext(fileInfo.file, fileInfo.size, { maxBytes: metadataBytes });
    meta.cwd = context.cwd || (context.complete ? initialPath : "");
    if (context.model) meta.model = context.model;
    meta.workspace = { path: meta.cwd, name: baseName(meta.cwd) || "(路径未核验)", repo: null, pathStatus: context.complete ? "complete" : "incomplete", pathSource: context.found ? "turn_context" : context.complete ? "session_meta" : "bounded_scan", initialPath };
    meta.title = titles.get(meta.id) || titleFromFile(fileInfo.file, meta.cwd || initialPath);
    const source = `codex-log:${meta.id}:${digest(path.resolve(fileInfo.file) + firstLine)}`;
    const rec = { offset: 0, carry: Buffer.alloc(0), carryOffset: 0, meta, lastMetric: null, source, mtime: fileInfo.mtime };
    files.set(fileInfo.file, rec);
    for (const e of sessionMetaEvents(meta)) {
      const signature = digest(JSON.stringify({ workspace: meta.workspace, model: meta.model }));
      emit({ ...makeEvent("codex", keyOf("codex", meta.id), e.type, e.data, context.at || meta.createdAt || new Date(fileInfo.mtime).toISOString()), id: `${source}:metadata:v2:${signature}` });
    }
    if (titles.has(meta.id)) {
      emit({ ...makeEvent("codex", keyOf("codex", meta.id), "session.upsert", { title: meta.title }, meta.createdAt || new Date(fileInfo.mtime).toISOString()), id: `${source}:title:${digest(meta.title)}` });
    }
    if (fileInfo.size > tailBytes) {
      const start = fileInfo.size - tailBytes;
      const prefix = readRange(fileInfo.file, start - 1, 1).toString("utf8");
      processBuffer(rec, readRange(fileInfo.file, start, tailBytes), start, prefix !== "\n");
    } else {
      processBuffer(rec, readRange(fileInfo.file, 0, fileInfo.size), 0, false);
    }
    rec.offset = fileInfo.size;
  }

  function scanOnce() {
    if (scanning) return;
    scanning = true;
    try {
      if (!fs.existsSync(root)) return;
      refreshTitles();
      const cutoff = Date.now() - maxAgeDays * DAY_MS;
      const list = walkRollouts(root)
        .filter((f) => f.mtime >= cutoff)
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, maxFiles);
      const seen = new Set();
      for (const info of list) {
        seen.add(info.file);
        let rec = files.get(info.file);
        if (!rec) {
          discover(info);
          continue;
        }
        if (titles.has(rec.meta.id) && titles.get(rec.meta.id) !== rec.meta.title) {
          rec.meta.title = titles.get(rec.meta.id);
          const data = { title: rec.meta.title };
          emit({ ...makeEvent("codex", keyOf("codex", rec.meta.id), "session.upsert", data, new Date(info.mtime).toISOString()), id: `${rec.source}:title:${digest(rec.meta.title)}` });
        }
        if (info.size > rec.offset) {
          const start = rec.offset;
          const length = Math.min(info.size - start, 2 * 1024 * 1024);
          const buffer = readRange(info.file, start, length);
          rec.mtime = info.mtime;
          rec.offset += buffer.length;
          processBuffer(rec, buffer, start, false);
        } else if (info.size < rec.offset) {
          discover(info);
        }
      }
      for (const key of [...files.keys()]) {
        if (!seen.has(key)) files.delete(key);
      }
      lastScanAt = nowISO();
      lastResult = { fileCount: list.length, newestAt: list[0] ? new Date(list[0].mtime).toISOString() : null };
    } catch {
      /* 扫描失败不致命 */
    } finally {
      scanning = false;
    }
  }

  async function probe() {
    if (!fs.existsSync(root)) {
      return { id: "codex", status: "not_found", detail: `未找到 ${root}` };
    }
    const list = walkRollouts(root);
    const newest = list.reduce((acc, f) => (f.mtime > (acc?.mtime || 0) ? f : acc), null);
    return {
      id: "codex",
      status: list.length ? "available" : "empty",
      detail: `最近 ${maxAgeDays} 天 ${lastResult.fileCount} 个会话（最多 ${maxFiles}）${newest ? ` · 最新 ${new Date(newest.mtime).toLocaleString("zh-CN", { hour12: false })}` : ""}`,
      fileCount: list.length,
      lastEventAt: lastResult.newestAt,
    };
  }

  function start() {
    scanOnce();
    if (!timer) {
      timer = setInterval(scanOnce, pollMs);
      timer.unref?.();
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    id: "codex",
    start,
    stop,
    probe,
    scanOnce,
    get files() {
      return [...files.keys()];
    },
    get lastScanAt() {
      return lastScanAt;
    },
    capabilities: { prompt: false, approve: false, stop: false, focus: false, resume: false, open: false },
  };
}
