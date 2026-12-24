import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isObject } from "@cedarloom/contracts/schema";
import { escaped } from "@cedarloom/shared/child";
import { help } from "@cedarloom/shared/help";
import { directoryAdvice } from "./advice/directory.mjs";
import { memoryAdvice } from "./advice/memory.mjs";
import { skillAdvice, UNUSED_DAYS } from "./advice/skills.mjs";
function usageRows() {
  const scan = spawnSync(process.execPath, [fileURLToPath(import.meta.resolve("@cedarloom/monitor/scan")), "--since", `${UNUSED_DAYS}d`, "--json"], { encoding: "utf8", timeout: 12e4, killSignal: "SIGKILL", maxBuffer: 256 << 20, windowsHide: true });
  let rows;
  try {
    rows = JSON.parse(scan.stdout).usage;
  } catch {
  }
  if (scan.status !== 0 || !Array.isArray(rows)) return scan.error?.message || scan.stderr.split("\n")[0] || `the usage scan exited with status ${scan.status}`;
  return rows.filter(isObject);
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  if (process.argv.length > 2) {
    console.error("usage: node advice.mjs");
    process.exitCode = 2;
  } else {
    const usage = usageRows();
    for (const line of [...skillAdvice(usage), ...memoryAdvice(usage), ...await directoryAdvice()]) console.log(escaped(line));
  }
}
