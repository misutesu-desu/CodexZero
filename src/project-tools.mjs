import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { atomicJson, readJson } from "./cache-service.mjs";
import { codexZeroHome } from "./paths.mjs";

const hash = value => createHash("sha256").update(value).digest("hex");
const run = promisify(execFile);
const defaults = { notes: "", memory: false, backups: false, delta: false };

export async function projectRoot(cwd) {
  if (!cwd || !path.isAbsolute(cwd)) throw new Error("Choose a project folder");
  const dir = await fs.realpath(cwd);
  if (dir === path.parse(dir).root || !(await fs.stat(dir)).isDirectory()) throw new Error("Choose a project folder");
  return dir;
}

export function storage(dir, home = codexZeroHome()) {
  return path.join(home, "projects", hash(process.platform === "win32" ? dir.toLowerCase() : dir));
}

function normalize({ notes, memory, backups, delta }) {
  if (typeof notes !== "string" || notes.length > 4000 ||
      [memory, backups, delta].some(value => typeof value !== "boolean")) throw new Error("Invalid project settings");
  return { notes, memory, backups, delta };
}

export async function projectSettings(dir, home, value) {
  const file = path.join(storage(dir, home), "preferences.json");
  if (value !== undefined) await atomicJson(file, normalize(value));
  return normalize(await readJson(file, defaults));
}

function inside(root, file) {
  const relative = path.relative(root, file);
  return relative && relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

async function regularFile(root, relative) {
  const file = path.resolve(root, relative);
  if (!inside(root, file) || !inside(root, await fs.realpath(file)) || !(await fs.lstat(file)).isFile()) {
    throw new Error("Expected a regular project file");
  }
  return file;
}

export function deltaText(text, previous) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const hashes = lines.map(hash);
  if (!Array.isArray(previous)) return { hashes, output: text };
  let first = 0, tail = 0;
  while (first < hashes.length && hashes[first] === previous[first]) first++;
  if (first === hashes.length && first === previous.length) return { hashes, output: "Unchanged since previous read." };
  while (tail < Math.min(hashes.length, previous.length) - first &&
    hashes.at(-1-tail) === previous.at(-1-tail)) tail++;
  const added = lines.slice(first, lines.length-tail).join("");
  const change = "@@ -" + (first+1) + "," + (previous.length-first-tail) + " +" + (first+1) + "," + (hashes.length-first-tail) + " @@\n" + added;
  return { hashes, output: change.length < text.length || !added ? change : text };
}

export async function deltaRead(cwd, relative, thread, home, full = false) {
  const root = await projectRoot(cwd);
  if (!(await projectSettings(root, home)).delta) throw new Error("Enable Delta Reading for this project");
  const file = await regularFile(root, relative);
  if ((await fs.stat(file)).size > 2_000_000) throw new Error("Delta Reading supports files up to 2 MB");
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await fs.readFile(file));
  if (text.includes("\0")) throw new Error("Expected UTF-8 text");
  const cache = path.join(storage(root, home), "reads", hash(JSON.stringify([thread, file])) + ".json");
  const { hashes, output } = deltaText(text, full ? null : await readJson(cache, null));
  await atomicJson(cache, hashes);
  return output;
}

async function digest(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

export async function checkpoint(root, home) {
  const { stdout } = await run("git", ["ls-files", "--cached", "-z", "--", "."],
    { cwd: root, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  const files = [...new Set(stdout.split("\0").filter(Boolean))];
  if (!files.length) throw new Error("No tracked project files to back up");
  const base = path.join(storage(root, home), "checkpoints");
  await fs.mkdir(path.join(base, "objects"), { recursive: true });
  const entries = [];
  for (const name of files) {
    let file;
    try { file = await regularFile(root, name); }
    catch (error) {
      if (error.code === "ENOENT") { entries.push({ name, missing: true }); continue; }
      throw error;
    }
    const id = await digest(file);
    const blob = path.join(base, "objects", id);
    if (!await fs.access(blob).then(() => true, () => false)) {
      const temp = blob + "." + randomUUID();
      try {
        await fs.copyFile(file, temp, fs.constants.COPYFILE_EXCL);
        if (await digest(temp) !== id) throw new Error("Backup verification failed");
        await fs.rename(temp, blob);
      } finally { await fs.rm(temp, { force: true }); }
    }
    entries.push({ name, id });
  }
  const label = new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID().slice(0,8);
  await atomicJson(path.join(base, label + ".json"), { root, entries });
  return label;
}

export async function exportCheckpoint(root, home, label) {
  if (!/^[0-9T.Z-]+-[0-9a-f]{8}$/.test(label)) throw new Error("Invalid checkpoint");
  const base = path.join(storage(root, home), "checkpoints");
  const { entries } = await readJson(path.join(base, label + ".json"), {});
  const output = path.join(base, "export-" + randomUUID());
  await fs.mkdir(output);
  for (const { name, id, missing } of entries) {
    if (missing) continue;
    const file = path.resolve(output, name);
    if (!inside(output, file) || !/^[0-9a-f]{64}$/.test(id)) throw new Error("Invalid checkpoint entry");
    const blob = path.join(base, "objects", id);
    if (await digest(blob) !== id) throw new Error("Backup verification failed");
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.copyFile(blob, file, fs.constants.COPYFILE_EXCL);
  }
  return output;
}
