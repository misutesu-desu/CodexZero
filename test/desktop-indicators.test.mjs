import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDashboard, readPreferences, savePreferences, threadPreferences } from "../src/desktop-indicators.mjs";

async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zero-indicators-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("desktop indicators default to hidden, keep provider limits and reset AutoCompact", async t => {
  const dir = await temporary(t);
  const defaults = await readPreferences(dir);
  assert.deepEqual(defaults, { visible: false, percent: null, mode: "standard" });
  const params = { config: { model_auto_compact_token_limit: 24000 } };
  assert.deepEqual(threadPreferences(params, defaults), params);
  for (const percent of [0, 101, -1, 4.5, "77"]) {
    await assert.rejects(savePreferences({ ...defaults, percent }, dir));
  }
  const next = { visible: true, percent: 77, mode: "focused" };
  await savePreferences(next, dir);
  assert.deepEqual(await readPreferences(dir), next);
  assert.deepEqual(threadPreferences(params, next, true).config, {
    model_auto_compact_token_limit: 24000, model_post_turn_compact_threshold_percent: 77
  });
  assert.equal(threadPreferences(params, next).config["features.codex_zero_scoped_runtime"], true);
  await savePreferences(defaults, dir);
  assert.deepEqual(threadPreferences(params, await readPreferences(dir)), params);
});

test("dashboard isolates thread savings, handles old records, rollover and log replacement", async t => {
  const file = path.join(await temporary(t), "usage.jsonl");
  const now = new Date(2026, 11, 15, 12);
  const line = (event, fields) => JSON.stringify({ schema: "codex-zero-telemetry-v1", event, timestamp_ms: +now, ...fields }) + "\n";
  const read = createDashboard(file, async () => ({ cost: { usd: 0.2, partial: true }, enabled: false, keepWarmSupported: true }));
  assert.equal((await read(null, now)).usd, null);
  await fs.writeFile(file, line("usage", { input_tokens: 50, timestamp_ms: +new Date(2026,11,8) }) +
    line("exec_model_payload", { original_tokens: 80, tokens_eliminated: 60, thread_id: "a" }) +
    line("usage", { thread_id: "b", input_tokens: 20, output_tokens: 10, cached_input_tokens: 12 }));
  const a = await read("a", now);
  assert.equal(a.chat.saved, 60);
  assert.equal(a.chat.used, 0);
  assert.equal(a.all.used, 80);
  assert.equal(a.daily.at(-1).used, 30);
  assert.equal(a.weekly.at(-2).used, 50);
  assert.equal(a.usd, 0.2);
  assert.equal(a.warm, false);
  assert.equal((await read("b", now)).chat.saved, 0);
  await fs.appendFile(file, line("exact_duplicate_result", { thread_id: "a", original_tokens: 50, tokens_eliminated: 20 }));
  assert.equal((await read("a", now)).chat.saved, 80);
  await fs.writeFile(file, line("usage", { input_tokens: 10 }));
  assert.equal((await read("a", now)).chat, null);
  await assert.rejects(read("../outside", now));
});

test("settings menu and shortcut work without a General search entry", async () => {
  const { runInNewContext } = await import("node:vm");
  const source = await fs.readFile(new URL("../assets/indicators-preload.cjs", import.meta.url), "utf8");
  const listeners = {};
  function node(tag) {
    return {
      tag, style: {}, children: [], setAttribute() {},
      append(child) { this.children.push(child); child.parentElement = this; },
      prepend(child) { this.children.unshift(child); child.parentElement = this; },
      remove() { this.parentElement.children = this.parentElement.children.filter(item => item !== this); },
      showModal() { this.open = true; },
      close() { this.open = false; this.onclose({ currentTarget: this }); }
    };
  }
  const window = { addEventListener(name, action) { listeners[name] = action; } };
  window.top = window;
  const body = node("body");
  let nav = node("nav"), tick;
  const document = {
    body, readyState: "complete", createElement: node,
    getElementById: id => nav?.children.find(item => item.id === id),
    querySelector: selector => selector === "[data-settings-nav-scroll-container]" ? nav : null
  };
  let prefs = { visible: false, percent: null, mode: "standard" };
  const ipcRenderer = { async invoke(channel, action, value) {
    assert.equal(channel, "codexzero:indicators");
    if (action === "save") prefs = value;
    return prefs;
  }};
  runInNewContext(source, { window, document, require: () => ({ ipcRenderer }),
    location: { protocol: "app:", hostname: "-", pathname: "/", hash: "" },
    setInterval(callback) { tick = callback; } });
  await new Promise(resolve => setImmediate(resolve));
  tick();
  assert.equal(nav.children.length, 1);
  assert.equal(nav.children[0].textContent, "CodexZero");
  nav.children[0].onclick();
  const dialog = body.children[0];
  assert.equal(dialog.open, true);
  const toggle = dialog.children.flatMap(item => item.children).find(item => item.tag === "input");
  toggle.checked = true;
  await toggle.onchange();
  assert.equal(prefs.visible, true);
  dialog.close();
  nav = null;
  const shortcut = { code: "KeyZ", ctrlKey: true, altKey: true, shiftKey: true,
    preventDefault() {}, stopPropagation() {} };
  listeners.keydown(shortcut);
  assert.equal(body.children[0].open, true);
  listeners.keydown(shortcut);
  assert.equal(body.children.length, 0);
});
