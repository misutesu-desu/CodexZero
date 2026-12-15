import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { artifactRoot, codexZeroHome, telemetryPath } from "./paths.mjs";
import { readProviders } from "./provider-store.mjs";
import { startProviderBridge } from "./provider-bridge.mjs";
import { PROVIDER_ID, requireSameProvider, providerModel, findProvider, selectedModel, customThreadParams, customTurnParams } from "./provider-router.mjs";
import { CacheMonitor } from "./cache-monitor.mjs";
import { discovery, rtkEnvironment } from "./provider-rtk.mjs";
import { isPackagedPatchedCore } from "./core-updates.mjs";
import { prepareDesktopState } from "./desktop-state-migration.mjs";
import { readPreferences, threadPreferences } from "./desktop-indicators.mjs";
import { checkpoint, projectRoot, projectSettings } from "./project-tools.mjs";

export function providerCoreEnvironment(core, { home, environment = process.env } = {}) {
  if (!isPackagedPatchedCore(core)) return environment;
  const scoped = { ...environment, CODEX_ZERO_HOME: home ?? codexZeroHome(environment) };
  return {
    ...scoped,
    CODEX_SQLITE_HOME: path.join(scoped.CODEX_ZERO_HOME, "desktop-sqlite"),
    CODEX_ZERO_ARTIFACT_DIR: artifactRoot(scoped),
    CODEX_ZERO_TELEMETRY_FILE: telemetryPath(scoped),
  };
}

/** A transparent JSON RPC shim. Ordinary models never pass through the HTTP bridge. */
export async function runProviderAppServer({ core, args, home, input = process.stdin, output = process.stdout, error = process.stderr, environment = process.env }) {
  const bridge = await startProviderBridge({ home, environment });
  environment = providerCoreEnvironment(core, { home, environment });
  if (isPackagedPatchedCore(core)) {
    await fs.mkdir(environment.CODEX_SQLITE_HOME, { recursive: true });
    await prepareDesktopState(core, environment);
    const features = ["compact_exec_output", "lossless_terminal_codec", "command_aware_projection",
      "exact_duplicate_results", "event_driven_wait"];
    args = [...features.flatMap(feature => ["-c", "features.codex_zero_" + feature + "=true"]), ...args];
  }
  environment = rtkEnvironment(environment, discovery({ environment }));
  const providerConfig = customThreadParams({}, { id: "unused" }, bridge.baseUrl, bridge.token).config[`model_providers.${PROVIDER_ID}`];
  const toml = `{ ${Object.entries(providerConfig).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ")} }`;
  const appearanceServer = path.resolve(import.meta.dirname, "..", "bin", "sidebar-appearance-mcp.mjs");
  const appearanceConfig = `{ command = ${JSON.stringify(process.execPath)}, args = [${JSON.stringify(appearanceServer)}], env = { CODEX_ZERO_HOME = ${JSON.stringify(home ?? codexZeroHome(environment))} }, startup_timeout_sec = 5, tool_timeout_sec = 120 }`;
  const child = spawn(core, ["-c", `model_providers.${PROVIDER_ID}=${toml}`, "-c", `mcp_servers.codexzero_appearance=${appearanceConfig}`, ...args], {
    env: environment, windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
  });
  child.stderr.pipe(error, { end: false });
  const pending = new Map();
  const threads = new Map();
  const active = new Set();
  const queues = new Map();
  const userPending = new Map();
  let sequence = 0;
  const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
  const emit = message => output.write(`${JSON.stringify(message)}\n`);
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = `cz_internal_${++sequence}`;
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error("Codex did not respond")); }, 30000);
    pending.set(id, { resolve, reject, timeout });
    send({ id, method, params });
  });
  const enqueue = (id, work) => {
    const queued = (queues.get(id) || Promise.resolve()).catch(() => {}).then(work);
    queues.set(id, queued);
    void queued.finally(() => { if (queues.get(id) === queued) queues.delete(id); }).catch(() => {});
    return queued;
  };
  const cache = new CacheMonitor({ home, rpc, enqueue,
    isBusy: id => active.has(id) || (userPending.get(id) || 0) > 0 });
  cache.start();
  function remember(result, params = {}) {
    cache.remember(result);
    if (result?.thread?.id && result.modelProvider) {
      const previous = threads.get(result.thread.id);
      threads.set(result.thread.id, { ...previous, ...params, model: result.model,
        modelProvider: result.modelProvider, cwd: result.cwd,
        approvalPolicy: result.approvalPolicy, sandboxPolicy: result.sandbox ?? result.sandboxPolicy,
        runtimeWorkspaceRoots: result.runtimeWorkspaceRoots,
        permissions: result.activePermissionProfile?.id ?? params.permissions ?? previous?.permissions });
    }
  }
  const responses = createInterface({ input: child.stdout, crlfDelay: Infinity });
  responses.on("line", line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    cache.notify(message);
    const waiter = pending.get(message.id);
    if (waiter) {
      clearTimeout(waiter.timeout); pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message || "Codex request failed"));
      else waiter.resolve(message.result);
      return;
    }
    const threadId = message.params?.threadId ?? message.params?.thread?.id;
    if (message.method === "turn/started") active.add(threadId);
    if (message.method === "turn/completed") active.delete(threadId);
    if (message.method === "thread/closed") threads.delete(threadId);
    if (message.method === "thread/compacted" && threads.has(threadId)) {
      threads.get(threadId).projectContext = null;
    }
    emit(message);
  });

  async function request(message) {
    if (message.id == null || !message.method) { send(message); return; }
    const params = message.params || {};
    try {
      if (["config/value/write", "config/batchWrite"].includes(message.method)) {
        const edits = params.edits ?? [params];
        const customSelection = edits.find(edit =>
          ((edit.keyPath === "model" || edit.keyPath?.endsWith(".model")) && String(edit.value).startsWith("custom/")) ||
          ((edit.keyPath === "model_provider" || edit.keyPath?.endsWith(".model_provider")) && edit.value === PROVIDER_ID));
        if (customSelection) {
          if (edits.some(edit => !/(^|\.)(model|model_provider|model_reasoning_effort)$/.test(edit.keyPath))) {
            throw new Error("Choose a custom model separately from other setting changes");
          }
          if (String(customSelection.value).startsWith("custom/")) findProvider(await readProviders(home), customSelection.value);
          const directory = home ?? codexZeroHome();
          await fs.mkdir(directory, { recursive: true });
          const filePath = path.resolve(directory, "provider-selection.json");
          const version = randomUUID();
          const temporary = `${filePath}.${version}.tmp`;
          await fs.writeFile(temporary, JSON.stringify({ version, edits }), { mode: 0o600 });
          await fs.rename(temporary, filePath);
          // Desktop explicitly supports session model choices when a global
          // config write is overridden. Keep its native picker behavior while
          // storing this choice outside the subscription's config.toml.
          emit({ id: message.id, result: { status: "okOverridden", version, filePath, overriddenMetadata: null } });
          return;
        }
      }
      if (message.method === "model/list") {
        const result = await rpc(message.method, params);
        const providers = (await readProviders(home)).filter(p => p.enabled);
        if (!result.nextCursor) result.data.push(...providers.map(providerModel));
        emit({ id: message.id, result }); return;
      }
      if (message.method === "thread/read") {
        const result = await rpc(message.method, params);
        remember(result, params);
        emit({ id: message.id, result }); return;
      }
      if (["thread/start", "thread/resume", "thread/fork"].includes(message.method)) {
        let model = params.model;
        if (message.method !== "thread/start") {
          const saved = params.threadId
            ? await rpc("thread/read", { threadId: params.threadId, includeTurns: false })
            : null;
          model ??= saved?.thread?.model;
          requireSameProvider(saved?.thread, model, params.modelProvider, params);
        }
        const provider = findProvider(await readProviders(home), model);
        let routed = provider ? customThreadParams(params, provider, bridge.baseUrl, bridge.token) : params;
        if (!params.ephemeral && isPackagedPatchedCore(core)) {
          routed = threadPreferences(routed, await readPreferences(environment.CODEX_ZERO_HOME), provider);
        }
        if (params.ephemeral) routed = { ...routed, config: { ...routed.config, "mcp_servers.codexzero_appearance": { enabled: false, command: "" } } };
        const result = await rpc(message.method, routed);
        remember(result, routed);
        emit({ id: message.id, result }); return;
      }
      if (message.method === "turn/start") {
        await cache.cancel(params.threadId);
        cache.userActivity(params.threadId);
        const state = threads.get(params.threadId);
        const model = selectedModel(params) ?? state?.model;
        requireSameProvider(state, model, params.modelProvider);
        cache.select(params.threadId, params, model);
        const provider = findProvider(await readProviders(home), model);
        const root = !state?.ephemeral && state?.cwd && isPackagedPatchedCore(core)
          ? await projectRoot(params.cwd || state.cwd).catch(() => null) : null;
        const project = root ? await projectSettings(root, environment.CODEX_ZERO_HOME) : null;
        if (project?.backups) await checkpoint(root, environment.CODEX_ZERO_HOME);
        if (provider || state?.modelProvider === PROVIDER_ID) {
          let routed = provider ? customTurnParams(params, provider) : params;
          if (state?.sandboxPolicy && !routed.sandboxPolicy && !routed.permissions) {
            routed = { ...routed, sandboxPolicy: state.sandboxPolicy };
          }
          const result = await rpc(message.method, routed);
          const updated = threads.get(params.threadId);
          if (updated) updated.model = model;
          emit({ id: message.id, result }); return;
        }
        let turn = params;
        let projectContext;
        if (state?.modelProvider === "openai" && project && Array.isArray(params.input)) {
          const context = [];
          if (project.memory && project.notes.trim()) context.push("Project notes\n" + project.notes.trim());
          if (project.delta) {
            const helper = path.resolve(import.meta.dirname, "../codex-zero.cmd");
            context.push("For repeated text file reads from the project root use " + JSON.stringify(helper) +
              " delta <file>. Output is full text or a replacement hunk against your last read. Use --full if unsure, after compaction or before edits. Use ordinary reads if unavailable.");
          }
          projectContext = context.join("\n");
          if (projectContext && state.projectContext !== projectContext) {
            turn = { ...params, input: [{ type: "text", text: projectContext, text_elements: [] }, ...params.input] };
          }
        }
        const result = await rpc(message.method, turn);
        if (state) { state.model = model; state.projectContext = projectContext; }
        emit({ id: message.id, result }); return;
      }
      if (message.method === "turn/steer") cache.userActivity(params.threadId);
      if (message.method === "thread/list" && params.modelProviders == null) {
        send({ ...message, params: { ...params, modelProviders: [] } }); return;
      }
      // Unhandled methods, account operations, approvals and server request replies
      // are forwarded byte for byte semantically without changing subscription auth.
      send(message);
    } catch (failure) {
      emit({ id: message.id, error: { code: -32000, message: failure.message } });
    }
  }
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on("line", line => {
    let message;
    try { message = JSON.parse(line); } catch { emit({ id: null, error: { code: -32700, message: "Invalid JSON" } }); return; }
    const threadId = message.params?.threadId;
    if (threadId && ["turn/start", "thread/resume"].includes(message.method)) {
      userPending.set(threadId, (userPending.get(threadId) || 0) + 1);
      void enqueue(threadId, async () => {
        try { await request(message); }
        finally { const count = (userPending.get(threadId) || 1) - 1; if (count) userPending.set(threadId, count); else userPending.delete(threadId); }
      });
    } else void request(message);
  });
  lines.on("close", () => { cache.close(); child.stdin.end(); });
  const code = await new Promise((resolve, reject) => { child.once("exit", code => resolve(code ?? 1)); child.once("error", reject); }).finally(async () => {
    cache.close(); lines.close(); responses.close();
    for (const waiter of pending.values()) { clearTimeout(waiter.timeout); waiter.reject(new Error("Codex stopped")); }
    pending.clear(); await cache.close(); await bridge.close();
  });
  return code;
}
