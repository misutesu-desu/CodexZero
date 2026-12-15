import path from "node:path";
import { atomicJson, readCacheSnapshot, readJson, validateThreadId } from "./cache-service.mjs";
import { codexZeroHome, telemetryPath } from "./paths.mjs";
import { TelemetryReader } from "./telemetry-reader.mjs";
export { setCacheEnabled } from "./cache-service.mjs";

const defaults = { visible: false, percent: null, mode: "standard" };

function preferences({ visible, percent, mode, options }) {
  if (typeof visible !== "boolean" || !["standard", "focused"].includes(mode) ||
      !(percent === null || (Number.isInteger(percent) && percent >= 1 && percent <= 100))) {
    throw new TypeError("Invalid indicator settings");
  }
  const next = { visible, percent, mode };
  if (options != null) {
    const allowed = ["smartCache", "lazy", "compact", "performance", "updates"];
    if (typeof options !== "object" || Array.isArray(options) ||
        Object.entries(options).some(([key, value]) => !allowed.includes(key) || typeof value !== "boolean")) {
      throw new TypeError("Invalid optimization");
    }
    next.options = { ...options };
  }
  return next;
}

export async function readPreferences(home = codexZeroHome()) {
  try {
    return preferences(await readJson(path.join(home, "indicators.json"), defaults));
  } catch { return { ...defaults }; }
}

export async function savePreferences(value, home = codexZeroHome()) {
  const next = preferences(value);
  await atomicJson(path.join(home, "indicators.json"), next);
  return next;
}

export function threadPreferences(params, settings, custom) {
  const config = { ...params.config };
  if (settings.percent != null) config.model_post_turn_compact_threshold_percent = settings.percent;
  if (settings.options?.lazy && !custom) {
    config["features.mcp_lazy_stdio_startup"] = true;
    config["features.deferred_tool_world_state"] = true;
  }
  if (settings.options?.smartCache && !custom) config["features.defer_environment_context"] = true;
  if (settings.options?.compact && !config.experimental_compact_prompt_file) {
    config.compact_prompt = [config.compact_prompt ?? "Summarize the conversation for the next turn without continuing the task.",
      "Retain the current objective, exact user constraints and corrections, decisions and rationale, changed files, verified results, unresolved errors and next steps. Separate facts from assumptions. Exclude credentials and repetitive logs."].join("\n");
  }
  if (!custom && settings.mode === "focused") {
    for (const feature of ["code_mode", "code_mode_only", "codex_zero_scoped_runtime"]) {
      config["features." + feature] = true;
    }
  }
  return Object.keys(config).length ? { ...params, config } : params;
}

function totals() {
  return { before: 0, saved: 0, input: 0, cached: 0, used: 0 };
}

function add(row, event) {
  const count = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
  if (event.event === "usage") {
    row.input += count(event.input_tokens);
    row.cached += count(event.cached_input_tokens);
    row.used += count(event.input_tokens) + count(event.output_tokens);
  } else if (["exec_model_payload", "exact_duplicate_result"].includes(event.event)) {
    row.before += count(event.original_tokens);
    row.saved += count(event.tokens_eliminated);
  }
}

function day(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
}

export function createDashboard(file = telemetryPath(), snapshot = readCacheSnapshot) {
  let reader = new TelemetryReader(file);
  const chats = new Map(), days = new Map(), profiles = new Map();
  let all = totals(), pending;
  function reset() {
    chats.clear();
    profiles.clear();
    days.clear();
    all = totals();
  }
  function record(map, key, event) {
    if (!map.has(key)) map.set(key, totals());
    add(map.get(key), event);
  }
  return async (id, now = new Date()) => {
    if (id != null) validateThreadId(id);
    pending ??= reader.read({ onReset: reset, onRecord(event) {
      add(all, event);
      if (event.thread_id) record(chats, event.thread_id, event);
      if (event.thread_id && ["usage", "exec_model_payload", "exact_duplicate_result"].includes(event.event)) {
        const recent = profiles.get(event.thread_id) ?? [];
        const row = totals();
        add(row, event);
        recent.unshift({ kind: event.event, used: row.used || row.before - row.saved, saved: row.saved });
        if (recent.length > 8) recent.pop();
        profiles.set(event.thread_id, recent);
      }
      if (Number.isFinite(event.timestamp_ms)) record(days, day(new Date(event.timestamp_ms)), event);
    }}).catch(error => {
      reader = new TelemetryReader(file);
      reset();
      throw error;
    }).finally(() => { pending = null; });
    await pending;
    const today = day(now);
    const series = (length, span) => Array.from({ length }, (_, i) => {
      const row = totals();
      for (let j = 0; j < span; j++) {
        const values = days.get(today - (length - i - 1) * span - j);
        if (values) for (const key of Object.keys(row)) row[key] += values[key];
      }
      return row;
    });
    const state = id ? await snapshot(id) : null;
    const cost = state?.cost;
    return { all, chat: chats.get(id) ?? null, daily: series(7, 1), weekly: series(4, 7),
      recent: profiles.get(id) ?? [], context: state?.context,
      warm: state?.keepWarmSupported ? state.enabled : null, minutes: state?.settings?.minutes,
      remaining: state?.warmth?.remainingMs,
      usd: Number.isFinite(cost?.usd) ? cost.usd : null, partial: !!cost?.partial };
  };
}

export const dashboard = createDashboard();
