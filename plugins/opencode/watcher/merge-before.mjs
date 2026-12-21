import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { devNull, tmpdir } from "node:os";
import { gitProgram, hookFreeGit } from "../core/git.mjs";
import { approvalOf } from "../extensions/verify.mjs";
import { childEnv } from "../core/policy.mjs";
import { appendEvent, readJournal, reduceRun } from "../core/journal.mjs";
import { runStep, stepName } from "../core/point-step.mjs";
import { TEMPLATE } from "./run-journal.mjs";
const POINT = "merge.before";
const MERGE_HELD = "CedarLoom merge.before held";
const mergeRun = (repo, n) => `merge-${createHash("sha256").update(`${repo.toLowerCase()}#${n}`).digest("hex").slice(0, 16)}`;
function verifiedTree(clone, head) {
  const git = gitProgram();
  if (!git) throw new Error("git not found on PATH");
  hookFreeGit(clone, git)("cat-file", "-e", `${head}^{commit}`);
  const raw = execFileSync(git, ["--no-replace-objects", "-C", clone, "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never", "cat-file", "commit", head], { env: childEnv(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 << 20, timeout: 3e4, killSignal: "SIGKILL" });
  const hash = createHash(head.length === 64 ? "sha256" : "sha1").update(`commit ${raw.length}\0`).update(raw).digest("hex");
  const tree = /^tree ([0-9a-f]{40}(?:[0-9a-f]{24})?)\n/.exec(raw.toString("latin1"))?.[1];
  if (hash !== head || !tree) throw new Error(`not merged: the clone's commit object ${head.slice(0, 7)} does not hash to its name`);
  return tree;
}
function mergeHolds(steps, at, log) {
  if (!steps.length) return [];
  const input = { ...at, tree: at.tree() };
  const runId = mergeRun(input.repo, input.pr);
  const approved = new Map(steps.flatMap((s) => "ext" in s ? [[s.ext, approvalOf(s.ext.split("/")[0] ?? "")]] : []));
  const ruleHash = createHash("sha256").update(JSON.stringify([steps, [...approved]])).digest("hex");
  let known = [];
  try {
    const { events } = readJournal(runId);
    if (!events.length) appendEvent(runId, { event: "run.started", repo: input.repo, template: TEMPLATE, risk: "critical", pr: input.pr });
    known = reduceRun(runId, events).verdicts.filter((v) => v.step === POINT && v.treeSha === input.tree && v.baseSha === input.base.sha && v.ruleHash === ruleHash);
  } catch (e) {
    log(`merge.before journal not read: ${e.message}`);
  }
  const holds = [];
  for (const [i, step] of steps.entries()) {
    const name = stepName(step);
    const reviewer = `${i + 1}. ${name}`;
    if ("ext" in step && !approved.get(step.ext)) {
      holds.push({ step, name, text: "no verdict: the extension is not approved" });
      continue;
    }
    const kept = known.findLast((v2) => v2.reviewer === reviewer);
    if (kept) {
      if (kept.verdict === "fail") holds.push({ step, name, text: "its hold on this head stands" });
      continue;
    }
    const v = runStep(POINT, step, { point: POINT, ...input }, tmpdir());
    if (v.verdict !== "void") {
      try {
        appendEvent(runId, { event: "verdict.recorded", step: POINT, reviewer, verdict: v.verdict, treeSha: input.tree, baseSha: input.base.sha, ruleHash, durationMs: Math.max(0, v.ms) });
      } catch (e) {
        log(`merge.before verdict of ${name} not recorded: ${e.message}`);
      }
    }
    if (v.verdict !== "pass") holds.push({ step, name, text: v.verdict === "void" ? `no verdict: ${v.text}` : v.text });
  }
  return holds;
}
const holdLine = (h) => `${h.name}: ${h.text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim().slice(0, 300) || "held"}`;
export {
  MERGE_HELD,
  POINT,
  holdLine,
  mergeHolds,
  mergeRun,
  verifiedTree
};
