import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordArtifact } from "../core/journal.mjs";
import { runStep } from "../core/point-step.mjs";
import { message } from "./common.mjs";
const MAX_CONTEXT = 4e3;
const MAX_RED_INPUT = 1e5;
const oneLine = (text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, 300);
const lines = (text) => text.replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, "\n").replace(new RegExp("[^\\P{Cc}\\n\\t]|\\p{Cf}", "gu"), "").trim().slice(0, MAX_CONTEXT);
const why = (v) => `${v.verdict === "void" ? "no verdict: " : ""}${oneLine(v.text) || "did not pass"}`;
const removed = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
  }
};
function inTemp(point, step, input) {
  const cwd = mkdtempSync(join(tmpdir(), "cedarloom-point-"));
  try {
    return runStep(point, step, input, cwd);
  } finally {
    removed(cwd);
  }
}
function readyHold(steps, input) {
  for (const step of steps) {
    const v = inTemp("ready.before", step, { point: "ready.before", ...input });
    if (v.verdict !== "pass") return `ready.before ${v.step}: ${why(v)}`;
  }
  return null;
}
function fitItems(items, overhead) {
  let bytes = overhead, kept = 0;
  while (kept < items.length) {
    const next = Buffer.byteLength(JSON.stringify(items[kept])) + 1;
    if (bytes + next > MAX_RED_INPUT) break;
    bytes += next;
    kept++;
  }
  return kept;
}
function redCiContext(steps, input, warn) {
  const context = { texts: [], outputs: [] };
  if (!steps.length) return context;
  const baseInput = { point: "followUp.redCi", ...input, failed: [], logs: [] };
  const failedOverhead = Buffer.byteLength(JSON.stringify({
    ...baseInput,
    ...input.failed.length ? { failedLeftOut: input.failed.length } : {},
    ...input.logs.length ? { logsLeftOut: input.logs.length } : {}
  }));
  const keptFailed = fitItems(input.failed, failedOverhead);
  const failed = input.failed.slice(0, keptFailed);
  const failedLeftOut = keptFailed < input.failed.length ? { failedLeftOut: input.failed.length - keptFailed } : {};
  const withFailed = { ...baseInput, failed, ...failedLeftOut };
  const keptLogs = fitItems(input.logs, Buffer.byteLength(JSON.stringify({
    ...withFailed,
    ...input.logs.length ? { logsLeftOut: input.logs.length } : {}
  })));
  const seen = {
    ...withFailed,
    logs: input.logs.slice(0, keptLogs),
    ...keptLogs < input.logs.length ? { logsLeftOut: input.logs.length - keptLogs } : {}
  };
  for (const [i, step] of steps.entries()) {
    let v;
    try {
      v = inTemp("followUp.redCi", step, seen);
    } catch (e) {
      v = { step: `step ${i + 1}`, verdict: "void", text: message(e) };
    }
    context.outputs.push({ point: "followUp.redCi", step: `${i + 1}. ${v.step}`, verdict: v.verdict, text: v.text, head: input.head });
    const text = lines(v.text);
    if (v.verdict !== "pass") warn(`followUp.redCi ${v.step}: ${why(v)}`);
    else if (text) context.texts.push({ step: v.step, text });
  }
  return context;
}
function recordRedCi(job, step, outputs, warn) {
  if (!outputs.length) return;
  let dir;
  try {
    dir = mkdtempSync(join(tmpdir(), "cedarloom-redci-"));
    for (const [i, output] of outputs.entries()) {
      const name = `followUp.redCi.${i + 1}.json`;
      writeFileSync(join(dir, name), `${JSON.stringify(output)}
`, { mode: 384 });
      recordArtifact(job, { sourcePath: join(dir, name), name, kind: "point", step });
    }
  } catch (e) {
    warn(`followUp.redCi outputs not recorded: ${message(e)}`);
  } finally {
    if (dir) removed(dir);
  }
}
export {
  readyHold,
  recordRedCi,
  redCiContext
};
