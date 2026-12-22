import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { escaped, printableJson } from "../core/policy.mjs";
import { readJobs } from "./common.mjs";
import { help } from "../core/help.mjs";
import { validateRunId } from "../core/journal.mjs";
import { redact } from "../core/redact.mjs";
import { stateFolder } from "../core/state.mjs";
import { dashValues } from "../shared/dash-values.mjs";
const USAGE = "usage: node watcher/log-tail.mjs <runId> [--step <id>] [--from <byte>] [--json]";
const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CHUNK = 1 << 20;
const MAX_LINE = 16 << 20;
class BadInput extends Error {
}
const ESC = String.raw`(?:\x1b|\\u001[bB]|\\x1[bB])`;
const ANSI = new RegExp(
  [
    String.raw`(?:${ESC}\[|\u009b)[0-?]*[ -/]*[@-~]`,
    String.raw`${ESC}\].*?(?:\x07|\\u0007|${ESC}(?:\\|\\\\)|$)`,
    ESC
  ].join("|"),
  "gm"
);
const plain = (text) => redact(text.replace(ANSI, ""));
function tail(file, from) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is no regular file`);
    const at = (length, position) => {
      const buf = Buffer.alloc(length);
      return buf.subarray(0, readSync(fd, buf, 0, length, position));
    };
    if (from > 0) {
      const before = at(1, from - 1);
      if (!before.length) throw new BadInput(`--from ${from} is past the end of the output`);
      if (before[0] !== 10) throw new BadInput(`--from ${from} is not the start of a line: pass the next offset of an earlier read`);
    }
    for (let want = CHUNK; ; want *= 4) {
      const buf = at(want, from), end = buf.lastIndexOf(10) + 1;
      if (end > 0 || buf.length < want) return { text: plain(buf.subarray(0, end).toString("utf8")), next: from + end };
      if (want >= MAX_LINE) throw new Error(`a line of the output is longer than ${MAX_LINE} bytes`);
    }
  } finally {
    closeSync(fd);
  }
}
function outputOf(runId, step) {
  const job = readJobs().jobs.findLast((j) => j.flow?.run === runId && (step === void 0 || j.flow.step === step));
  if (!job?.flow) throw new Error(`run ${runId}: no worker${step === void 0 ? "" : ` of step ${step}`}`);
  if (job.sessionProvider !== "plain" || !JOB_ID.test(job.job)) throw new Error(`run ${runId}: the worker of step ${job.flow.step} keeps no output file (${job.sessionProvider} provider)`);
  const dir = join(stateFolder(), "session", "plain", job.job);
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`run ${runId}: the worker of step ${job.flow.step} has no output yet`);
  return { step: job.flow.step, file: join(dir, "output.jsonl") };
}
function runCli(argv, out) {
  let parsed;
  const options = { json: { type: "boolean" }, step: { type: "string", multiple: true }, from: { type: "string", multiple: true } };
  try {
    parsed = parseArgs({ args: dashValues(argv, options), allowPositionals: true, options });
  } catch {
    throw new BadInput(USAGE);
  }
  const { values, positionals } = parsed;
  const [runId] = positionals;
  if (runId === void 0 || positionals.length !== 1 || (values.step?.length ?? 0) > 1 || (values.from?.length ?? 0) > 1) throw new BadInput(USAGE);
  const [step] = values.step ?? [], [fromText] = values.from ?? [];
  if (fromText !== void 0 && !/^\d{1,15}$/.test(fromText)) throw new BadInput(USAGE);
  const from = fromText === void 0 ? 0 : Number(fromText), json = values.json ?? false;
  try {
    validateRunId(runId);
  } catch (e) {
    throw new BadInput(e.message);
  }
  const found = outputOf(runId, step);
  let read;
  try {
    read = tail(found.file, from);
  } catch (e) {
    if (e.code === "ENOENT") throw new Error(`run ${runId}: the worker of step ${found.step} has no output yet`);
    throw e;
  }
  if (json) out(printableJson({ runId, step: found.step, ...read }));
  else {
    process.stdout.write(read.text.split("\n").map((line) => escaped(line)).join("\n"));
    console.error(`next ${read.next}`);
  }
  return 0;
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    console.error(escaped(e.message.split("\n")[0] ?? ""));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
export {
  tail
};
