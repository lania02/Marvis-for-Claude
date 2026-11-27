// DSH Agent Bridge（P0，只读）
// 把 DSH 的 session/event 全量转发到本地 Mission Control hub。
// 安装：见仓库 docs/mission-control-p0.md。配置走环境变量，避免引入额外依赖。
export const name = "dsh-agent-bridge";
export const inject = ["sessions"];

const DEFAULT_HUB = "http://127.0.0.1:4317";
const FLUSH_MS = 500;
const BATCH_SIZE = 50;
const MAX_BUFFER = 2000;
const MAX_STRING = 1500;

export function clipDeep(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === "string") return value.length > MAX_STRING ? value.slice(0, MAX_STRING) + "…" : value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (depth >= 5) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, 40)
      .map((v) => clipDeep(v, depth + 1))
      .filter((v) => v !== undefined);
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "encrypted_content") continue;
      const clipped = clipDeep(v, depth + 1);
      if (clipped !== undefined) out[k] = clipped;
    }
    return out;
  }
  return undefined;
}

export function sessionInfo(session) {
  const header = session?.header || {};
  return {
    id: header.id ?? session?.id ?? null,
    cwd: session?.cwd || session?.context?.cwd || header.cwd || "",
    title: session?.title || session?.name || header.title || header.name || "",
    origin: header.origin || null,
    delegationDepth: header.delegationDepth ?? 0,
    parentId: header.parentId ?? header.parentSessionId ?? null,
  };
}

export function eventEnvelope(session, event) {
  if (!event || typeof event.type !== "string") return null;
  return {
    v: 1,
    kind: "event",
    session: sessionInfo(session),
    event: {
      type: event.type,
      seq: event.seq ?? null,
      time: event.time ?? Date.now(),
      data: clipDeep(event.data ?? {}),
    },
  };
}

export function createBridge({ hubUrl = DEFAULT_HUB, token = "", logger = console } = {}) {
  const target = String(hubUrl).replace(/\/+$/, "");
  let buffer = [];
  let timer = null;
  let sending = false;
  let stopped = false;
  let dropped = 0;

  function schedule() {
    if (timer || stopped) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, FLUSH_MS);
    timer.unref?.();
  }

  function send(payload) {
    if (!payload || stopped) return false;
    if (buffer.length >= MAX_BUFFER) {
      buffer.shift();
      dropped += 1;
    }
    buffer.push(payload);
    schedule();
    return true;
  }

  async function flush() {
    if (sending || !buffer.length || stopped) return;
    sending = true;
    const batch = buffer.splice(0, BATCH_SIZE);
    try {
      const res = await fetch(`${target}/ingest/dsh`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { "x-cc-viz-token": token } : {}),
        },
        body: JSON.stringify({ v: 1, kind: "batch", items: batch }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (error) {
      buffer.unshift(...batch);
      if (buffer.length > MAX_BUFFER) buffer.length = MAX_BUFFER;
      logger?.warn?.(`[dsh-agent-bridge] 上报失败：${error?.message || error}；缓存 ${buffer.length} 条`);
    } finally {
      sending = false;
      if (buffer.length && !stopped) schedule();
    }
  }

  async function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    await flush().catch(() => {});
    return { dropped };
  }

  return { send, flush, stop, get pending() { return buffer.length; }, get dropped() { return dropped; } };
}

export function apply(ctx, config = {}) {
  const logger = ctx?.logger ?? console;
  const bridge = createBridge({
    hubUrl: config.hubUrl || process.env.CC_VIZ_URL || DEFAULT_HUB,
    token: config.token || process.env.CC_VIZ_TOKEN || "",
    logger,
  });

  try {
    const sessions = typeof ctx?.sessions?.list === "function" ? ctx.sessions.list() : [];
    if (sessions.length) bridge.send({ v: 1, kind: "snapshot", sessions: sessions.map(sessionInfo) });
  } catch (error) {
    logger?.warn?.(`[dsh-agent-bridge] 初始会话快照失败：${error?.message || error}`);
  }

  const offEvent = ctx.on(
    "session/event",
    (session, event) => {
      try {
        const envelope = eventEnvelope(session, event);
        if (envelope) bridge.send(envelope);
      } catch (error) {
        // 绝不能把异常抛回 DSH 的共享 session 总线。
        logger?.error?.(`[dsh-agent-bridge] 处理 session/event 失败：${error?.message || error}`);
      }
    },
    { global: true },
  );

  const offDisposed = ctx.on(
    "session/disposed",
    (session) => {
      try {
        bridge.send({
          v: 1,
          kind: "event",
          session: sessionInfo(session),
          event: { type: "session/disposed", seq: null, time: Date.now(), data: {} },
        });
      } catch (error) {
        logger?.error?.(`[dsh-agent-bridge] 处理 session/disposed 失败：${error?.message || error}`);
      }
    },
    { global: true },
  );

  ctx.effect?.(() => () => {
    offEvent?.();
    offDisposed?.();
    void bridge.stop();
  });

  logger?.info?.("[dsh-agent-bridge] started");
}
