import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiAdapter, geminiInstalledVersion } from "../server/mission/providers/gemini.mjs";
import { createStore } from "../server/mission/store.mjs";

test("gemini adapter: presence-only state is labeled inferred", async () => {
  const events = [];
  const adapter = createGeminiAdapter({
    emit: (e) => events.push(e),
    probeFn: async () => ({ installed: true, version: "1.15.0", running: 3, visible: 0, error: null }),
  });
  await adapter.refresh();
  adapter.stop();

  const upsert = events.find((e) => e.type === "session.upsert");
  assert.equal(upsert.sessionKey, "gemini:app");
  assert.equal(upsert.data.confidence, "inferred");
  assert.equal(upsert.data.source, "presence");
  assert.equal(upsert.data.presence, "online");
  assert.match(upsert.data.detail, /3 进程/);

  const health = await adapter.probe();
  assert.equal(health.status, "running");
  assert.equal(health.version, "1.15.0");
});

test("gemini adapter: probe failure degrades to unknown instead of throwing", async () => {
  const events = [];
  const adapter = createGeminiAdapter({
    emit: (e) => events.push(e),
    probeFn: async () => ({ installed: true, version: null, running: null, visible: null, error: "EPERM" }),
  });
  await adapter.refresh();
  adapter.stop();
  const upsert = events.find((e) => e.type === "session.upsert");
  assert.equal(upsert.data.presence, "unknown");
  assert.match(upsert.data.detail, /EPERM/);
  assert.equal((await adapter.probe()).status, "unknown");
});

test("gemini adapter: an unchanged successful probe refreshes observed presence", async () => {
  const store = createStore();
  const adapter = createGeminiAdapter({ emit: store.emit, probeFn: async () => ({ installed: true, running: 3, visible: 1, version: "fixture", error: null }) });
  await adapter.refresh();
  store.tick(Date.now() + 61_000);
  assert.equal(store.get("gemini:app").presence, "unknown");
  await adapter.refresh();
  assert.equal(store.get("gemini:app").presence, "online");
  assert.equal(store.get("gemini:app").provenance.stale, false);
  assert.equal((await adapter.probe()).status, "running");
  adapter.stop();
});

test("gemini adapter: version lookup tolerates a missing directory", () => {
  assert.equal(geminiInstalledVersion("C:/definitely/not/here"), null);
});
