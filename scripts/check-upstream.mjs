import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { nativeAppReplacements } from "../src/native-provider-build.mjs";

const root = path.resolve(import.meta.dirname, "..");
const { core } = JSON.parse(readFileSync(path.join(root, "config/compatibility.json"), "utf8"));
const desktop = JSON.parse(readFileSync(path.join(root, "scripts/desktop-upstream.json"), "utf8"));
const git = (cwd, ...args) => execFileSync("git", args, {
  cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"]
}).trim();

async function checkCore() {
  const response = await fetch("https://api.github.com/repos/openai/codex/releases/latest", {
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error("GitHub HTTP " + response.status);
  const { tag_name: tag } = await response.json();
  if (!/^rust-v\d+\.\d+\.\d+$/.test(tag)) throw new Error("Unexpected stable release tag");
  const dir = mkdtempSync(path.join(os.tmpdir(), "codexzero-check-"));
  try {
    git(dir, "init", "--quiet", "--bare");
    git(dir, "fetch", "--quiet", "--depth=1", "https://github.com/openai/codex.git", "refs/tags/" + tag);
    const commit = git(dir, "rev-parse", "FETCH_HEAD^{commit}");
    console.log("Core:", core.upstreamTag, "->", tag, commit);
    if (tag === core.upstreamTag && commit !== core.upstreamCommit) throw new Error("Tag commit mismatch");
    git(dir, "read-tree", commit);
    git(dir, "apply", "--cached", "--check", path.join(root, "patches", "codex-" + core.upstreamTag + ".patch"));
    console.log("Patch applies. Build and regression tests are still required.");
    if (tag !== core.upstreamTag) process.exitCode = 1;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function checkDesktop() {
  const info = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 Version,InstallLocation | ConvertTo-Json -Compress"
  ], { encoding: "utf8", windowsHide: true }));
  console.log("Windows:", desktop.version, "->", info.Version);
  const archive = path.join(info.InstallLocation, "app", "resources", "app.asar");
  const replacements = await nativeAppReplacements(archive);
  console.log("Desktop patch preview:", replacements.size, "assets");
  if (info.Version !== desktop.version) process.exitCode = 1;
}

for (const check of [checkCore, ...(process.platform === "win32" && !process.argv.includes("--core-only") ? [checkDesktop] : [])]) {
  try {
    await check();
  } catch (error) {
    console.error(check.name, error.message);
    process.exitCode = 1;
  }
}
