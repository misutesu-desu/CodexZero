import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(3);
const mode = process.argv[2] === "cli" && args[0] === "providers" ? "settings"
  : process.argv[2] === "cli" && args[0] === "desktop" ? "desktop" : process.argv[2];

try {
  if (mode === "desktop") {
    const application = path.join(root, "CodexZero.exe");
    await fs.access(application);
    if (args.includes("--check")) {
      console.log(application);
      process.exit(0);
    }
    const child = spawn(application, [], {
      detached: true, windowsHide: false, stdio: "ignore",
      env: process.env
    });
    await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    child.unref();
    console.log("CodexZero started.");
  } else if (mode === "cli" && args[0] === "delta") {
    const { deltaRead } = await import("../src/project-tools.mjs");
    if (!args[1]) throw new Error("delta <file> [--full]");
    const thread = process.env.CODEX_THREAD_ID || "manual";
    process.stdout.write(await deltaRead(process.cwd(), args[1], thread, undefined, args.includes("--full")));
  } else if (mode === "cli") {
    const { codexZeroHome } = await import("../src/paths.mjs");
    const { core } = JSON.parse((await fs.readFile(path.join(root, "local-build.json"), "utf8")).replace(/^\uFEFF/, ""));
    const binary = path.resolve(root, core);
    if (path.basename(binary) !== "codex-zero-core.exe" || !binary.startsWith(path.join(root, "provider-runtime") + path.sep)) {
      throw new Error("The optimized CLI is missing from this build.");
    }
    process.env.CODEX_ZERO_BINARY = binary;
    process.env.CODEX_ZERO_DESKTOP_BINARY = path.join(root, "CodexZero.exe");
    process.env.CODEX_STOCK_BINARY = path.join(root, "desktop", "resources", "codex.exe");
    process.env.CODEX_ZERO_PORTABLE_ROOT = root;
    await fs.mkdir(codexZeroHome(), { recursive: true });
    const { main } = await import("../src/cli.mjs");
    const commands = ["run", "stock", "savings", "cache", "monitor", "mode", "doctor", "run-checks", "appearance", "artifacts", "help"];
    await main(commands.includes(args[0]) ? args : ["run", ...args]);
  } else if (mode === "settings") {
    const { startProviderSettings } = await import("../src/provider-settings.mjs");
    const settings = await startProviderSettings();
    try {
      const browser = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", settings.url], {
        windowsHide: true, stdio: "ignore"
      });
      await new Promise((resolve, reject) => {
        browser.once("error", reject);
        browser.once("exit", code => code === 0 ? resolve() : reject(new Error("Could not open settings")));
      });
      console.log("Settings are open in your browser. Press Ctrl+C when finished. This session closes in 10 minutes.");
      await new Promise(resolve => {
        const stop = setTimeout(resolve, 600000);
        process.once("SIGINT", () => { clearTimeout(stop); resolve(); });
      });
    } finally {
      await settings.close();
    }
  } else if (mode === "indicators") {
    const { cacheDirectory, readJson } = await import("../src/cache-service.mjs");
    const { warmth } = await import("../src/cache-accounting.mjs");
    const dir = cacheDirectory();
    do {
      const files = await fs.readdir(dir).catch(error => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      const snapshots = [];
      for (const file of files.filter(name => /^[a-zA-Z0-9_-]+\.json$/.test(name))) {
        const entry = await readJson(path.join(dir, file), null);
        if (entry?.model && entry.id && entry.id + ".json" === file) snapshots.push(entry);
      }
      console.clear();
      console.log("CodexZero  /  Recent chats  /  Estimates  /  Ctrl+C to close");
      if (!snapshots.length) console.log("Waiting for usage data.");
      else console.table(snapshots.sort((a, b) => (b.lastUserAt || 0) - (a.lastUserAt || 0)).slice(0, 8).map(item => ({
        Chat: item.id.slice(-8), Model: item.model, Cache: warmth(item).state,
        USD: Number.isFinite(item.cost?.usd) ? item.cost.usd.toFixed(4) + (item.cost.partial ? " (partial)" : "") : "unknown"
      })));
      if (!process.stdout.isTTY) break;
      await new Promise(resolve => setTimeout(resolve, 5000));
    } while (true);
  } else {
    throw new Error("Choose desktop, cli, settings or indicators.");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
