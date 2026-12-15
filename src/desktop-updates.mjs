import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { openDesktopAsar, findTargets } from "./asar-patch.mjs";
import { codexZeroHome } from "./paths.mjs";
import { atomicJson, readJson } from "./cache-service.mjs";
import { readPreferences } from "./desktop-indicators.mjs";

const root = path.resolve(import.meta.dirname, "..");
const markers = ["data-settings-nav-scroll-container", "data-composer-body"];

async function installedDesktop() {
  if (process.platform !== "win32") return null;
  const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 Version,InstallLocation | ConvertTo-Json -Compress"],
    { windowsHide: true, timeout: 15000 });
  if (!stdout.trim()) return null;
  const info = JSON.parse(stdout);
  const archive = await openDesktopAsar(path.join(info.InstallLocation, "app/resources/app.asar"));
  try {
    const targets = await findTargets(archive, markers, ["webview/assets"]);
    return { version: info.Version, compatible: markers.every(key => targets.get(key).length) &&
      !!archive.entry(".vite/build/preload.js") && !!archive.entry(".vite/build/early-bootstrap.js") };
  } finally { await archive.close(); }
}

export async function updateStatus({ home = codexZeroHome(), request = fetch, desktop = installedDesktop, now = Date.now() } = {}) {
  if ((await readPreferences(home)).options?.updates === false) return { disabled: true };
  const file = path.join(home, "version-check.json");
  const last = await readJson(file, null).catch(() => null);
  if (last && now >= last.time && now - last.time < 86400000) return last;
  const { core } = await readJson(path.join(root, "config/compatibility.json"));
  const pinned = JSON.parse(await fs.readFile(path.join(root, "scripts/desktop-upstream.json"), "utf8"));
  const result = { time: now, current: core.upstreamTag, packaged: pinned.version };
  try {
    const response = await request("https://api.github.com/repos/openai/codex/releases/latest", { signal: AbortSignal.timeout(10000) });
    if (response.ok) {
      const tag = (await response.json()).tag_name;
      if (/^rust-v\d+\.\d+\.\d+$/.test(tag)) result.latest = tag;
    }
  } catch {}
  try { result.desktop = await desktop(); } catch { result.desktop = null; }
  await atomicJson(file, result);
  return result;
}
