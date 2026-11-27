// Mission Control 持久化：追加 JSONL 事件 + 周期快照，零依赖。
// 语义：快照只加速启动；事件日志才是权威。事件写失败不影响内存状态。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;

export function defaultDataDir() {
  return process.env.CC_VIZ_DATA || path.join(os.homedir(), ".cc-viz", "mission");
}

function sanitize(value, depth = 0, maxString = 600) {
  if (value == null) return value;
  if (typeof value === "string") return value.length > maxString ? value.slice(0, maxString) + "…" : value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (depth >= 4) return undefined;
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((v) => sanitize(v, depth + 1, maxString)).filter((v) => v !== undefined);
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const s = sanitize(v, depth + 1, maxString);
      if (s !== undefined) out[k] = s;
    }
    return out;
  }
  return undefined;
}

function dateKey(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

export function createPersistence({
  dir = defaultDataDir(),
  retentionDays = 7,
  maxLineBytes = 16 * 1024,
  maxLoadEvents = 20_000,
} = {}) {
  let ready = false;
  let lastWriteAt = null;
  let writeError = null;
  const journalCursors = new Map();

  function ensure() {
    if (ready) return;
    fs.mkdirSync(dir, { recursive: true });
    ready = true;
    cleanup();
  }

  function cleanup() {
    try {
      const cutoff = Date.now() - retentionDays * DAY_MS;
      for (const name of fs.readdirSync(dir)) {
        if (!/^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
        const file = path.join(dir, name);
        const st = fs.statSync(file);
        if (st.mtimeMs < cutoff) fs.rmSync(file, { force: true });
      }
    } catch {
      /* 清理失败不影响运行 */
    }
  }

  function fileFor(date = new Date()) {
    return path.join(dir, `events-${dateKey(date)}.jsonl`);
  }

  function append(event) {
    try {
      ensure();
      const cleaned = sanitize(event);
      let line = JSON.stringify(cleaned);
      if (Buffer.byteLength(line) > maxLineBytes) {
        line = JSON.stringify({
          v: 1,
          id: event.id,
          at: event.at,
          provider: event.provider,
          sessionKey: event.sessionKey,
          type: event.type,
          data: { truncated: true, summary: String(cleaned?.data?.summary || cleaned?.data?.input || "") },
        });
      }
      const file = fileFor();
      fs.appendFileSync(file, line + "\n");
      const cursor = { file: path.basename(file), offset: fs.statSync(file).size };
      journalCursors.set(cursor.file, cursor.offset);
      lastWriteAt = new Date().toISOString();
      writeError = null;
      return cursor;
    } catch (error) {
      writeError = error instanceof Error ? error.message : String(error);
      return null;
    }
  }

  function saveSnapshot(snapshot) {
    try {
      ensure();
      // Recovery state is already bounded by the store. Generic display clipping
      // loses nested tools/subagents and silently reduces 200 sessions to 40.
      const complete = {
        ...snapshot,
        snapshotVersion: 2,
        journalCursors: snapshot?.journalCursors || Object.fromEntries(journalCursors),
      };
      const file = path.join(dir, "snapshot.json");
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(complete));
      fs.renameSync(tmp, file);
      lastWriteAt = new Date().toISOString();
      writeError = null;
      return true;
    } catch (error) {
      writeError = error instanceof Error ? error.message : String(error);
      return false;
    }
  }

  function load() {
    ensure();
    let snapshot = null;
    try {
      const raw = fs.readFileSync(path.join(dir, "snapshot.json"), "utf8");
      snapshot = JSON.parse(raw);
    } catch {
      snapshot = null;
    }
    const cutoff = Date.now() - retentionDays * DAY_MS;
    let names = [];
    try {
      names = fs
        .readdirSync(dir)
        .filter((n) => /^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n))
        .sort();
    } catch {
      names = [];
    }
    const events = [];
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (st.mtimeMs < cutoff) continue;
        const bytes = fs.readFileSync(file);
        let start = 0;
        let end;
        while ((end = bytes.indexOf(10, start)) !== -1) {
          const line = bytes.subarray(start, end).toString("utf8");
          start = end + 1;
          if (!line.trim()) continue;
          try {
            const event = JSON.parse(line);
            if (!event || typeof event !== "object") continue;
            events.push({ ...event, journalCursor: { file: name, offset: start } });
          } catch {
            /* 跳过损坏行，保留其余历史 */
          }
        }
        journalCursors.set(name, start);
      } catch {
        /* 单个文件失败继续 */
      }
    }
    const trimmed = events.length > maxLoadEvents ? events.slice(events.length - maxLoadEvents) : events;
    return { snapshot, events: trimmed };
  }

  function info() {
    let files = [];
    let bytes = 0;
    try {
      files = fs.readdirSync(dir).filter((n) => /^events-|^snapshot\.json$/.test(n));
      for (const n of files) {
        try {
          bytes += fs.statSync(path.join(dir, n)).size;
        } catch {
          /* ignore */
        }
      }
    } catch {
      files = [];
    }
    return { dir, retentionDays, files: files.length, bytes, lastWriteAt, writeError };
  }

  return { append, saveSnapshot, load, info, fileFor, cleanup, get dir() { return dir; } };
}
