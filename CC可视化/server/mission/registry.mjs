// 适配器健康度：探测「装没装 / 跑没跑 / 接没接上」，让空看板能自解释。
import { nowISO } from "./core.mjs";

export function createRegistry({ adapters = [], refreshMs = 30_000 } = {}) {
  const health = new Map();
  const activity = new Map();
  let timer = null;

  async function refresh() {
    for (const adapter of adapters) {
      try {
        const result = (await adapter.probe?.()) || { id: adapter.id, status: "unknown", detail: "无 probe" };
        const previous = health.get(adapter.id) || {};
        health.set(adapter.id, {
          id: adapter.id,
          status: result.status || previous.status || "unknown",
          detail: result.detail || previous.detail || "",
          version: result.version || previous.version || null,
          lastEventAt: activity.get(adapter.id) || result.lastEventAt || previous.lastEventAt || null,
          checkedAt: nowISO(),
        });
      } catch (error) {
        health.set(adapter.id, {
          id: adapter.id,
          status: "error",
          detail: String(error?.message || error),
          checkedAt: nowISO(),
        });
      }
    }
    return snapshot();
  }

  function markEvent(provider) {
    const at = nowISO();
    activity.set(provider, at);
    const current = health.get(provider);
    if (current) {
      current.lastEventAt = at;
      current.detail = current.detail || "正在接收事件";
    } else {
      health.set(provider, { id: provider, status: "connected", detail: "正在接收事件", lastEventAt: at, checkedAt: at });
    }
  }

  function snapshot() {
    return adapters.map(
      (adapter) =>
        health.get(adapter.id) || { id: adapter.id, status: "unknown", detail: "尚未探测", lastEventAt: null, checkedAt: null },
    );
  }

  async function start() {
    await refresh();
    if (!timer) {
      timer = setInterval(() => void refresh(), refreshMs);
      timer.unref?.();
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { start, stop, refresh, markEvent, snapshot };
}
