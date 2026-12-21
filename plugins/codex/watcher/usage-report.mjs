import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "../core/config.mjs";
import { stateFolder } from "../core/state.mjs";
import { parseUsageSamples, usageReport } from "../shared/account-usage.mjs";
const FILE = join(stateFolder(), "watcher", "usage-samples.json");
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    if (process.argv.length > 2) throw new Error("usage: node usage-report.mjs");
    let text = null;
    try {
      text = readFileSync(FILE, "utf8");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    const samples = text === null ? null : parseUsageSamples(text);
    if (text !== null && !samples) throw new Error(`${FILE} is corrupt; the watcher's next host capacity check writes it again`);
    console.log(JSON.stringify(usageReport(samples, resolveConfig({ project: null, skipProject: true }).usage.lines), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
