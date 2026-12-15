import fs from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { verifyCoreCompatibility } from "../src/core-compatibility.mjs";

const root = path.resolve(process.argv[2] ?? "work/CodexZero-Plus");
const manifest = JSON.parse((await fs.readFile(path.join(root, "local-build.json"), "utf8")).replace(/^\uFEFF/, ""));
const cores = [path.join(root, "desktop/resources/codex.exe"), path.join(root, manifest.core)];
for (const [name, command, expected] of [
  ["short", "Write-Output 'marker-ok'", ["marker-ok"]],
  ["repeated", "1..250 | ForEach-Object { Write-Output warning-repeat }; Write-Output 'error-marker-73'", ["warning-repeat", "error-marker-73"]],
  ["unique", "1..120 | ForEach-Object { Write-Output ('line-' + $_ + '-end') }", Array.from({length:120}, (_,i)=>"line-"+(i+1)+"-end")],
  ["mixed", "Write-Output 'first-marker'; 1..150 | ForEach-Object { Write-Output warning-repeat }; node -e 'console.log(String.fromCharCode(115,111,110,45,351,287))'; exit 2", ["first-marker","warning-repeat","son-şğ"]]
]) {
  if (process.argv[3] && name !== process.argv[3]) continue;
  const sizes = [];
  const outputs = [];
  for (const core of cores) {
    const { toolOutput, toolName } = await verifyCoreCompatibility(core, { outputProbe: command });
    let content = toolOutput.split(/Output:\r?\n/).at(-1);
    if (toolOutput.startsWith("{")) {
      const data = JSON.parse(toolOutput);
      content = data.codec ? JSON.parse(data.output).runs.map(run => run.text.repeat(run.count)).join("") : data.output;
    }
    outputs.push(content);
    let index = -1;
    for (const needle of expected) {
      index = toolOutput.indexOf(needle,index+1);
      assert.ok(index >= 0, name + ": missing " + needle);
    }
    if (name === "mixed") assert.match(toolOutput, /(?:exit_code":|code )\s*2/);
    sizes.push(Buffer.byteLength(toolOutput));
    console.log(name, path.basename(core), toolName, sizes.at(-1));
  }
  assert.equal(outputs[1], outputs[0], name + ": reconstructed output changed");
  assert.ok(sizes[1] <= sizes[0] + 8, name + ": unexpected output growth");
  console.log("byte reduction %", (100*(1-sizes[1]/sizes[0])).toFixed(1));
}
