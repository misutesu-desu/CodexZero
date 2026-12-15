import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkpoint, exportCheckpoint, projectSettings, deltaRead } from "../src/project-tools.mjs";
import { readPreferences, savePreferences, threadPreferences } from "../src/desktop-indicators.mjs";
import { updateStatus } from "../src/desktop-updates.mjs";

async function fixture(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "cz-project-"));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "project"), home = path.join(temp, "store");
  await fs.mkdir(root);
  return { root, home };
}

test("delta reads are opt-in, project and thread scoped, and full text can be recovered", async t => {
  const { root, home } = await fixture(t);
  const file = path.join(root, "a.txt");
  const old = "unchanged line\r\n".repeat(80) + "önce\n";
  await fs.writeFile(file, old);
  const read = (thread, full) => deltaRead(root, "a.txt", thread, home, full);
  await assert.rejects(read("a"), /Enable/);
  await projectSettings(root, home, { ...await projectSettings(root,home), delta: true });
  assert.equal(await read("a"), old);
  assert.match(await read("a"), /Unchanged/);
  const next = old.replace("önce", "sonra");
  await fs.writeFile(file, next);
  assert.equal(await read("a"), "@@ -81,1 +81,1 @@\nsonra\n");
  assert.equal(await read("b"), next);
  assert.equal(await read("a", true), next);
  await fs.writeFile(file, "");
  assert.equal(await read("a"), "@@ -1,81 +1,0 @@\n");
  await assert.rejects(deltaRead(root, "../a", "a", home));
});

test("tracked worktree edits are preserved without changing the index or overwriting current work", async t => {
  const { root, home } = await fixture(t);
  const git = (...args) => execFileSync("git", args, { cwd: root, windowsHide: true });
  git("init", "-q");
  const file = path.join(root, "staged.txt");
  await fs.writeFile(file, "staged");
  git("add", "staged.txt");
  await fs.writeFile(file, "working");
  await fs.writeFile(path.join(root, "private.txt"), "untracked");
  const label = await checkpoint(root, home);
  await fs.writeFile(file, "changed");
  const output = await exportCheckpoint(root, home, label);
  assert.equal(await fs.readFile(path.join(output, "staged.txt"), "utf8"), "working");
  assert.equal(await fs.readFile(file, "utf8"), "changed");
  assert.equal(String(git("show", ":staged.txt")), "staged");
  assert.deepEqual(await fs.readdir(output), ["staged.txt"]);
  await assert.rejects(exportCheckpoint(root, home, "../outside"));
});

test("settings preserve default model choices and the daily check never installs", async t => {
  const { home } = await fixture(t);
  const settings = await readPreferences(home);
  assert.deepEqual(threadPreferences({},settings,false), {});
  const options = { lazy: true, smartCache: true, compact: true, performance: true };
  await savePreferences({ ...settings, options }, home);
  const config = threadPreferences({ config: { compact_prompt: "Keep tests" } }, await readPreferences(home), false).config;
  assert.ok(config["features.mcp_lazy_stdio_startup"]);
  assert.ok(config["features.defer_environment_context"]);
  assert.match(config.compact_prompt,/Keep tests\nRetain/);
  assert.equal(threadPreferences({}, { options }, true).config["features.mcp_lazy_stdio_startup"], undefined);
  let checks = 0;
  const check = () => updateStatus({ home, desktop: async () => null, request: async () => {
    checks++;
    return { ok: true, json: async () => ({ tag_name: "rust-v0.200.1" }) };
  }});
  assert.equal((await check()).latest, "rust-v0.200.1");
  await check();
  assert.equal(checks, 1);
  await savePreferences({ ...settings, options: { updates: false } }, home);
  assert.ok((await check()).disabled);
});
