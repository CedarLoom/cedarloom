import { realpathSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { help } from "../core/help.mjs";
import { stateFolder } from "../core/state.mjs";
import { parseExtensionProvider } from "./manifest.mjs";
import { escapeLines, runExtensionProvider, stopExtensionRuns } from "./run.mjs";
const USAGE = "usage: node batch.mjs run <extension id>/<provider> (JSON on stdin)";
const BATCH_MS = 180 * 6e4;
const OUTPUT_BYTES = 64 << 20;
async function runBatch(name, input) {
  const ref = parseExtensionProvider(name);
  if (!ref) throw new Error(`${name} is no <extension id>/<provider>`);
  const res = await runExtensionProvider(join(stateFolder(process.env), "extensions"), ref.id, ref.provider, "batch", ["run", input], { timeoutMs: BATCH_MS, maxOutputBytes: OUTPUT_BYTES });
  if (!("output" in res)) throw new Error(`${name} run refused`);
  const answers = res.output["answers"];
  const prompts = JSON.parse(input).prompts.length;
  if (answers.length !== prompts) throw new Error(`${name} answered ${answers.length} of ${prompts} prompts`);
  return { answers };
}
const SELF = fileURLToPath(import.meta.url);
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [sub, name, ...rest] = process.argv.slice(2);
  if (sub !== "run" || name === void 0 || rest.length) {
    console.error(USAGE);
    process.exit(2);
  }
  let stopped = false;
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
    stopped = true;
    process.exitCode = 1;
    stopExtensionRuns();
  });
  try {
    const input = await text(process.stdin);
    if (stopped) throw new Error(`${name} run stopped before it started`);
    console.log(JSON.stringify(await runBatch(name, input)));
  } catch (e) {
    console.error(escapeLines(e.message).replaceAll("\n", "; "));
    process.exit(1);
  }
}
export {
  BATCH_MS,
  runBatch
};
