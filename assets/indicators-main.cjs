"use strict";
const { ipcMain, app, dialog, shell } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const file = path.resolve(process.resourcesPath, "..", "..", "src", "desktop-indicators.mjs");
const selection = new WeakMap();
let checking;
function versions() {
  return checking ??= import(pathToFileURL(path.join(path.dirname(file), "desktop-updates.mjs")).href)
    .then(module => module.updateStatus()).finally(() => { checking = null; });
}
app.whenReady().then(() => setTimeout(() => void versions().catch(() => {}), 12000).unref());

ipcMain.handle("codexzero:indicators", async (event, action, value) => {
  if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error("Invalid frame");
  const url = new URL(event.senderFrame.url);
  if (url.protocol !== "app:" || url.hostname !== "-") throw new Error("Invalid origin");
  const service = await import(pathToFileURL(file).href);
  if (action === "read") return service.readPreferences();
  if (action === "versions") return versions();
  if (["choose", "project", "export"].includes(action)) {
    const tools = await import(pathToFileURL(path.join(path.dirname(file), "project-tools.mjs")).href);
    if (action === "choose") {
      const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
      if (result.canceled) return null;
      const dir = await tools.projectRoot(result.filePaths[0]);
      selection.set(event.sender, dir);
      const base = path.join(tools.storage(dir), "checkpoints");
      const labels = await require("node:fs/promises").readdir(base).catch(() => []);
      return { dir, settings: await tools.projectSettings(dir), labels: labels.filter(name => name.endsWith(".json")).sort().reverse() };
    }
    const dir = selection.get(event.sender);
    if (!dir || value.dir !== dir) throw new Error("Select the project again");
    if (action === "project") return tools.projectSettings(dir, undefined, value.settings);
    const folder = await tools.exportCheckpoint(dir, undefined, value.label);
    if (await shell.openPath(folder)) throw new Error("Cannot open folder");
    return true;
  }
  if (action === "save") return service.savePreferences(value);
  if (action === "stats") return service.dashboard(value);
  if (action === "warm") return (await service.setCacheEnabled(value.id, value.enabled)).enabled;
  throw new Error("Unknown action");
});
