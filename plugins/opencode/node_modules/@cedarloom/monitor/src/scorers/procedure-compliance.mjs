import { events, isEdit } from "./transcript.mjs";
import { TESTS } from "./tests-run.mjs";
const name = "procedure-compliance";
const version = 1;
const description = "Whether the run followed the workflow steps its instructions name.";
const passingScore = 0.5;
const samplingRate = 100;
const labels = [{ value: "compliant", score: 1 }, { value: "minor-gap", score: 0.5 }, { value: "skipped-rules", score: 0 }];
const RISK = /^\s*Risk:\s*(routine|elevated|critical)\b/im;
const PUSH = /(?:^|[;&|(]\s*)git\s+(?:-\S+\s+)*push\b/;
const MANAGER = String.raw`(?:npx|bunx|npm|pnpm|yarn|bun)\s+(?:(?:run|exec|dlx|-[^\s;&|]*(?:\s+(?!(?:run|exec|dlx)\s)[^\s;&|-][^\s;&|]*)?)\s+)*`;
const E2E = new RegExp(String.raw`(?:^|[;&|(]\s*|\s--\s+)(?:\w+=\S*\s+)*(?:${MANAGER}(?:[\w.-]+:)*e2e(?::[\w.:-]+)?|(?:${MANAGER})?(?:[^\s;&|]*/)?(?:playwright\s+test|cypress\s+(?:run|open)))(?=[\s;&|)]|$)`);
const REVIEW = /\breview(?:\.mts)?\b|security-review/i;
function grade(transcripts) {
  const all = events(transcripts);
  const first = all.findIndex(isEdit), last = all.findLastIndex(isEdit);
  const done = (label, reason) => ({ label: label.value, score: label.score, reason });
  if (first < 0) return done(labels[0], "The run made no edit, so no workflow step was due.");
  const bash = (i) => {
    const e = all[i];
    return e?.kind === "call" && e.name === "Bash" ? String(e.input["command"] ?? "") : "";
  };
  const risk = all.slice(0, first).map((e) => e.kind === "text" ? RISK.exec(e.text)?.[1]?.toLowerCase() : void 0).findLast((r) => r);
  const missing = [];
  if (!risk) missing.push("no Risk: line before the first edit");
  const after = all.slice(last + 1).map((_, i) => bash(last + 1 + i));
  const push = after.findIndex((command) => PUSH.test(command));
  if (push >= 0 && ![...after.slice(0, push), after[push].slice(0, PUSH.exec(after[push]).index)].some((command) => TESTS.test(command))) missing.push("no check run after the last edit before the push");
  if (missing.length) return done(labels[2], `${missing.join("; ")}.`);
  const gaps = [];
  if ((risk === "elevated" || risk === "critical") && !all.some((e) => e.kind === "call" && (["Agent", "Task", "Skill"].includes(e.name) ? REVIEW.test(JSON.stringify(e.input)) : e.name === "Bash" && REVIEW.test(String(e.input["command"] ?? ""))))) gaps.push(`no review of ${risk} work`);
  if (all.some((_, i) => E2E.test(bash(i)))) gaps.push("an end-to-end test started locally");
  if (gaps.length) return done(labels[1], `${gaps.join("; ")}.`);
  return done(labels[0], "Every step the run shows was followed.");
}
export {
  description,
  grade,
  labels,
  name,
  passingScore,
  samplingRate,
  version
};
